/**
 * For the desktop app's tray (apps/desktop). Only when this server was started by
 * the app, which passes EZP_DESKTOP_TOKEN: a random value only the app knows,
 * sent back in x-ezp-desktop-token. With no window open there is no signed-in
 * page to ask, and the tray still has to say whether a run is going.
 *
 *   GET /desktop/state      what is running, waiting on a person, and failed lately; and what
 *                           people asked of the app (phones on the Wi-Fi, update now: f186)
 *   GET /desktop/inventory  how much this instance holds, for checking a moved copy (2.1.0, f184)
 *   POST /desktop/tls       the certificate the app answers phones with, for these names (f186)
 *   POST /desktop/report    what the app knows: its Wi-Fi listener, its update (f186)
 *
 * It says no more than the tray shows: names, numbers, the step, how far along; and
 * for a move, counts, and whether the stored git keys still open with this server's key.
 */
import { Router, type Request } from "express";
import crypto from "crypto";
import { DatabaseService } from "../services/Database.js";
import EZPipelineController from "../controllers/EZPipelineController.js";
import { readSetup } from "../services/setup.js";
import { decryptCredential } from "../services/gitCredentials.js";
import { AUTH_CONFIG } from "../config/index.js";
import { serverCertificate, authority } from "../services/phone/store.js";
import { fingerprint } from "../services/phone/x509.js";
import { desktopLink, type LanState, type UpdateReport } from "../services/phone/desktopLink.js";
import { alertUpdate } from "../services/phone/alerts.js";
import { SettingsService } from "../services/SettingsService.js";
import Logger from "../controllers/Logger.js";
import { errorCode } from "./errorCode.js";

const router = Router();
const TOKEN = process.env.EZP_DESKTOP_TOKEN ?? "";

/** The app's token, compared in constant time. Never true when the server was not started by the app. */
export function isDesktop(req: Request): boolean {
  const got = req.get("x-ezp-desktop-token") ?? "";
  if (TOKEN.length < 32 || got.length !== TOKEN.length) return false;
  return crypto.timingSafeEqual(Buffer.from(got), Buffer.from(TOKEN));
}

interface Row { id: string; target: string; status: string; active_step: string | null; percentage: number | null; build_number: number; started_at: string | null; ended_at: string | null }

router.get("/desktop/state", (req, res) => {
  if (!isDesktop(req)) { res.status(404).json({ error: "not_found", message: "Not found" }); return; }
  const db = DatabaseService.getInstance().getDb();
  const names = new Map(EZPipelineController.instance.targets.map((t) => [t.id, t.appName || t.id]));
  const view = (r: Row) => ({ id: r.id, pipelineId: r.target, pipeline: names.get(r.target) ?? r.target, number: r.build_number, step: r.active_step, percent: r.percentage ?? 0, startedAt: r.started_at, endedAt: r.ended_at });
  const going = db.prepare("SELECT id, target, status, active_step, percentage, build_number, started_at, ended_at FROM builds WHERE status IN ('running','paused') ORDER BY started_at").all() as Row[];
  const failed = db.prepare("SELECT id, target, status, active_step, percentage, build_number, started_at, ended_at FROM builds WHERE status = 'failed' AND ended_at >= datetime('now', '-1 day') ORDER BY ended_at DESC LIMIT 5").all() as Row[];
  let instance = "EZPipeline";
  try { instance = readSetup().instance.name || instance; } catch { /* not set up yet */ }
  res.json({
    instance,
    running: going.filter((r) => r.status === "running").map(view),
    waiting: going.filter((r) => r.status === "paused").map(view),
    failed: failed.map(view),
    requests: desktopLink.requests(),
  });
});

/**
 * The certificate the app answers phones with on the Wi-Fi: for these names and addresses,
 * signed by this instance's CA (both kept in the data folder, so they move with it). Never
 * while sign-in is off: then anyone on the network would be in.
 */
router.post("/desktop/tls", (req, res) => {
  if (!isDesktop(req)) { res.status(404).json({ error: "not_found", message: "Not found" }); return; }
  if (!AUTH_CONFIG.required) { res.status(409).json({ error: "sign_in_off", message: "Sign-in is turned off on this instance, so it does not answer phones." }); return; }
  const names = Array.isArray(req.body?.names) ? (req.body.names as unknown[]).filter((n): n is string => typeof n === "string").slice(0, 16) : [];
  if (!names.length) { res.status(400).json({ error: "names_required", message: "Send names: this computer's names and addresses." }); return; }
  try {
    const c = serverCertificate(names);
    res.json({ key: c.key, cert: c.cert, ca: c.ca, names: c.names, notAfter: c.notAfter, fingerprint: fingerprint(authority().cert) });
  } catch (e) {
    res.status(400).json({ error: errorCode(400), message: e instanceof Error ? e.message : String(e) });
  }
});

/** What the app knows that the server cannot: its Wi-Fi listener, its update. An update that is out alerts admins' phones once. */
router.post("/desktop/report", (req, res) => {
  if (!isDesktop(req)) { res.status(404).json({ error: "not_found", message: "Not found" }); return; }
  const b = (req.body ?? {}) as { lan?: LanState | null; update?: UpdateReport | null; origin?: string | null };
  desktopLink.report({ lan: b.lan, update: b.update, origin: b.origin });
  const u = b.update;
  if (u?.phase === "available" && u.version) {
    const settings = SettingsService.getInstance();
    if (settings.get("phone.updateAlerted") !== u.version) {
      settings.set("phone.updateAlerted", u.version);
      const db = DatabaseService.getInstance().getDb();
      const admin = (id: number) => (db.prepare("SELECT is_admin FROM users WHERE id = ?").get(id) as { is_admin?: number } | undefined)?.is_admin === 1;
      void alertUpdate({ kind: "available", version: u.version, current: u.current }, admin)
        .catch((e) => Logger.getInstance().warn(`Phone alert for ${u.version}: ${e instanceof Error ? e.message : String(e)}`));
    }
  }
  res.json({ ok: true });
});

/**
 * What a moved copy must still have: the app compares these before and after a move
 * (apps/desktop/electron/move.mjs). keysOpen < keys means the session key did not go along.
 */
router.get("/desktop/inventory", (req, res) => {
  if (!isDesktop(req)) { res.status(404).json({ error: "not_found", message: "Not found" }); return; }
  const db = DatabaseService.getInstance().getDb();
  const count = (table: string) => {
    try { return (db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get() as { n: number }).n; } catch { return 0; }
  };
  let keys: { secret: string }[] = [];
  try { keys = db.prepare("SELECT secret FROM git_credentials").all() as { secret: string }[]; } catch { /* no table yet */ }
  res.json({
    pipelines: EZPipelineController.instance.targets.length,
    runs: count("builds"),
    people: count("users"),
    tokens: count("api_tokens"),
    keys: keys.length,
    keysOpen: keys.filter((k) => !!k.secret && decryptCredential(k.secret) !== null).length,
  });
});

export default router;
