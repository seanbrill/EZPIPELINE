/**
 * Your phone (2.1.0, design f186): sign a phone in by scanning a code, alert it, let it
 * approve and update.
 *
 *   GET    /phone                  Settings › Your phone: Wi-Fi (on this computer), phones, keys
 *   PUT    /phone/lan              admins: phones on the Wi-Fi reach this computer, or not
 *   POST   /phone/pair             a code for the QR: once, for 10 minutes
 *   GET    /phone/code/:code       (open) is it still good: the page shows its steps first
 *   GET    /phone/manifest.webmanifest  (open) the Home Screen app that finishes signing in (iOS)
 *   POST   /phone/redeem           (open) the code, for a phone's own sign-in (90 days, renewed)
 *   POST   /phone/refresh          a phone's sign-in, renewed
 *   PUT    /phone/:id/push         that phone's Web Push subscription (only from that phone)
 *   PUT    /phone/:id              what it is alerted about, its name
 *   POST   /phone/:id/test         an alert, to see they work
 *   DELETE /phone/:id              signs it out and stops its alerts at once
 *   POST   /phone/act              (open) Approve, from an alert: its token is for one run
 *   GET    /phone/update           admins: this computer's update, as the desktop app said
 *   POST   /phone/update           admins: update this computer now (it waits for runs)
 */
import { Router, type Request, type Response } from "express";
import jwt from "jsonwebtoken";
import fs from "fs";
import path from "path";
import { authenticateToken } from "../middleware/auth.js";
import { JWT_SECRET } from "../config/secret.js";
import { AUTH_CONFIG } from "../config/index.js";
import { DatabaseService } from "../services/Database.js";
import { PermissionsService } from "../services/PermissionsService.js";
import EZPipelineController, { ApprovalError } from "../controllers/EZPipelineController.js";
import { readSetup } from "../services/setup.js";
import Logger from "../controllers/Logger.js";
import { addPhone, CODE_MINUTES, forgetPhoneCache, getPhone, hasAuthority, authority, listPhones, newCode, peekCode, phonePaired, removePhone, setSubscription, takeCode, updatePhone, vapidKeys } from "../services/phone/store.js";
import { fingerprint } from "../services/phone/x509.js";
import { validSubscription } from "../services/phone/webpush.js";
import { sendAlert } from "../services/phone/alerts.js";
import { desktopLink, startedByDesktop } from "../services/phone/desktopLink.js";
import { errorCode } from "./errorCode.js";

const router = Router();
const PHONE_LIFE = "90d";

const userOf = (req: Request) => (req as Request & { user: { id: number; username: string; isAdmin?: boolean; canManageUsers?: boolean; pid?: string; viaToken?: unknown } }).user;
const instanceName = () => { try { return readSetup().instance.name || "EZPipeline"; } catch { return "EZPipeline"; } };

/** A phone's sign-in: like a password's, and carrying the phone, so removing the phone ends it. */
function phoneToken(u: { id: number; username: string; is_admin?: number; can_manage_users?: number }, pid: string): string {
  return jwt.sign({ username: u.username, id: u.id, isAdmin: u.is_admin === 1, canManageUsers: u.can_manage_users === 1, pid }, JWT_SECRET, { expiresIn: PHONE_LIFE });
}

/** Where a phone reaches this instance, for the QR; null with why when it cannot. */
export function pairLink(code: string, origin: string | null): { url: string | null; via: "wifi" | "address" | null; secure: boolean; why?: string } {
  if (startedByDesktop()) {
    const lan = desktopLink.lan;
    if (!desktopLink.lanWanted) return { url: null, via: null, secure: false, why: "Turn on step 1 first: phones reach this computer over your Wi-Fi." };
    if (!lan?.on || !lan.port || !lan.addresses.length) return { url: null, via: null, secure: false, why: lan?.error || "This computer is starting to answer phones. A moment." };
    // The trust page first, over plain HTTP (the phone does not trust the certificate yet): the code in the #hash is never sent.
    return { url: `http://${lan.addresses[0]}:${lan.port}/#${code}`, via: "wifi", secure: true };
  }
  let base = "";
  try { base = readSetup().instance.url; } catch { /* not set up */ }
  if (!base && origin && !/^https?:\/\/(localhost|127\.|\[::1\])/.test(origin)) base = origin;
  if (!base) return { url: null, via: null, secure: false, why: "This EZPipeline has no address a phone can reach. Set its address in Settings › General." };
  return { url: `${base.replace(/\/+$/, "")}/pair?c=${encodeURIComponent(code)}`, via: "address", secure: base.startsWith("https://") };
}

router.get("/phone", authenticateToken, (req, res) => {
  const user = userOf(req);
  const desktop = startedByDesktop();
  const lan = desktopLink.lan;
  res.json({
    desktop,
    lan: desktop ? {
      wanted: desktopLink.lanWanted,
      on: !!lan?.on, port: lan?.port ?? null, names: lan?.names ?? [], addresses: lan?.addresses ?? [], error: lan?.error ?? null,
      fingerprint: hasAuthority() ? fingerprint(authority().cert) : null,
      authRequired: AUTH_CONFIG.required,
    } : null,
    address: (() => { try { return readSetup().instance.url || null; } catch { return null; } })(),
    phones: listPhones(user.id),
    thisPhone: user.pid ?? null,
    vapidKey: vapidKeys().publicKey,
  });
});

router.put("/phone/lan", authenticateToken, (req, res) => {
  const user = userOf(req);
  if (!user.isAdmin) { res.status(403).json({ error: "admin_only", message: "Only an admin can let phones on the Wi-Fi reach this computer." }); return; }
  if (!startedByDesktop()) { res.status(409).json({ error: "desktop_only", message: "Only EZPipeline on this computer (the desktop app) answers phones on the Wi-Fi." }); return; }
  const on = req.body?.on === true;
  if (on && !AUTH_CONFIG.required) { res.status(409).json({ error: "sign_in_off", message: "Sign-in is turned off on this instance, so it does not answer anything but this computer." }); return; }
  desktopLink.lanWanted = on;
  res.json({ wanted: on });
});

router.post("/phone/pair", authenticateToken, (req, res) => {
  const user = userOf(req);
  const { code, expiresAt } = newCode(user.id);
  const link = pairLink(code, req.get("origin") ?? null);
  res.json({ code, expiresAt, minutes: CODE_MINUTES, ...link });
});

router.get("/phone/code/:code", (req, res) => {
  const p = peekCode(String(req.params.code));
  res.json(p ? { ok: true, expiresAt: p.expiresAt, instance: instanceName() } : { ok: false, instance: instanceName() });
});

/** The Home Screen app for a code (iOS): it opens at /pair?c=… and signs itself in, in its own storage. */
router.get("/phone/manifest.webmanifest", (req, res) => {
  const code = typeof req.query.c === "string" && /^[A-Za-z0-9_-]{10,64}$/.test(req.query.c) ? req.query.c : null;
  res.type("application/manifest+json").json({
    id: "/", name: instanceName() === "EZPipeline" ? "EZPipeline" : `${instanceName()} · EZPipeline`, short_name: "EZPipeline",
    start_url: code ? `/pair?c=${code}` : "/", scope: "/", display: "standalone",
    background_color: "#09090b", theme_color: "#09090b",
    icons: [{ src: "/icon-192.png", sizes: "192x192", type: "image/png" }, { src: "/icon-512.png", sizes: "512x512", type: "image/png" }, { src: "/icon-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" }],
  });
});

router.post("/phone/redeem", (req, res) => {
  const b = req.body ?? {};
  const userId = takeCode(String(b.code ?? ""));
  if (!userId) { res.status(400).json({ error: "code_used", message: "That code was used, or it ran out. Scan a new one." }); return; }
  const u = DatabaseService.getInstance().getDb().prepare("SELECT id, username, is_admin, can_manage_users FROM users WHERE id = ?").get(userId) as { id: number; username: string; is_admin: number; can_manage_users: number } | undefined;
  if (!u) { res.status(400).json({ error: "code_used", message: "That account no longer exists." }); return; }
  const phone = addPhone(u.id, { name: String(b.name ?? "Phone"), platform: String(b.platform ?? "other"), os: typeof b.os === "string" ? b.os : null, app: b.app === true });
  Logger.getInstance().info(`Phone signed in: ${phone.name} for ${u.username}`);
  res.json({ token: phoneToken(u, phone.id), username: u.username, isAdmin: u.is_admin === 1, canManageUsers: u.can_manage_users === 1, phone });
});

router.post("/phone/refresh", authenticateToken, (req, res) => {
  const user = userOf(req);
  if (!user.pid) { res.status(400).json({ error: "phone_only", message: "Only a phone's sign-in is renewed here." }); return; }
  const u = DatabaseService.getInstance().getDb().prepare("SELECT id, username, is_admin, can_manage_users FROM users WHERE id = ?").get(user.id) as { id: number; username: string; is_admin: number; can_manage_users: number };
  res.json({ token: phoneToken(u, user.pid) });
});

/** This person's phone, or 404 (another's phone is not there to them). */
function mine(req: Request, res: Response) {
  const user = userOf(req);
  const p = getPhone(String(req.params.id));
  if (!p || p.userId !== user.id) { res.status(404).json({ error: "no_such_phone", message: "No such phone." }); return null; }
  return p;
}

router.put("/phone/:id/push", authenticateToken, (req, res) => {
  const p = mine(req, res);
  if (!p) return;
  if (userOf(req).pid !== p.id) { res.status(403).json({ error: "phone_only", message: "Only the phone itself can say where its alerts go." }); return; }
  if (req.body?.subscription === null) { setSubscription(p.id, null); res.json(getPhone(p.id)); return; }
  const sub = validSubscription(req.body?.subscription);
  if (!sub) { res.status(400).json({ error: "invalid_subscription", message: "That is not a push subscription from a phone's push service." }); return; }
  setSubscription(p.id, sub);
  if (typeof req.body?.app === "boolean") updatePhone(p.id, { app: req.body.app });
  res.json(getPhone(p.id));
});

router.put("/phone/:id", authenticateToken, (req, res) => {
  const p = mine(req, res);
  if (!p) return;
  res.json(updatePhone(p.id, { name: typeof req.body?.name === "string" ? req.body.name : undefined, alerts: req.body?.alerts && typeof req.body.alerts === "object" ? req.body.alerts : undefined }));
});

router.post("/phone/:id/test", authenticateToken, async (req, res) => {
  const p = mine(req, res);
  if (!p) return;
  const full = getPhone(p.id);
  if (!full?.subscription) { res.status(409).json({ error: errorCode(409), message: `${p.name} has not allowed notifications yet. Open EZPipeline on it and allow them.` }); return; }
  const reached = await sendAlert([{ ...full, subscription: full.subscription }], () => ({ title: "Alerts on this phone work", body: `From ${instanceName()}. Choose what you hear about in Settings › Your phone.`, url: "/settings/phone", tag: "ezp-test" }), "high");
  if (!reached) { res.status(502).json({ error: errorCode(502), message: `The push service did not take the alert for ${p.name}. If it keeps failing, remove the phone and pair it again.` }); return; }
  res.json({ ok: true });
});

router.delete("/phone/:id", authenticateToken, (req, res) => {
  const p = mine(req, res);
  if (!p) return;
  removePhone(p.id);
  forgetPhoneCache(p.id);
  res.json({ ok: true });
});

router.post("/phone/act", async (req, res) => {
  let d: { scope?: string; bid?: string; uid?: number; pid?: string };
  try { d = jwt.verify(String(req.body?.t ?? ""), JWT_SECRET) as typeof d; } catch { res.status(401).json({ error: "alert_expired", message: "That alert is too old to act on. Open the run instead." }); return; }
  if (d.scope !== "phone-act" || !d.bid || typeof d.uid !== "number" || !d.pid) { res.status(401).json({ error: "invalid_alert_token", message: "Not an alert's token." }); return; }
  if (req.body?.action !== "approve") { res.status(400).json({ error: "unknown_action", message: "The only action from an alert is approve." }); return; }
  if (!phonePaired(d.pid, d.uid)) { res.status(401).json({ error: "phone_removed", message: "This phone was removed. Pair it again." }); return; }
  const u = DatabaseService.getInstance().getDb().prepare("SELECT id, username FROM users WHERE id = ?").get(d.uid) as { id: number; username: string } | undefined;
  const build = DatabaseService.getInstance().getDb().prepare("SELECT target FROM builds WHERE id = ?").get(d.bid) as { target: string } | undefined;
  if (!u || !build) { res.status(404).json({ error: "not_found", message: "That run is gone." }); return; }
  if (!PermissionsService.getInstance().checkPermission(u.id, build.target, "run")) { res.status(403).json({ error: "forbidden", message: "You may no longer approve runs of this pipeline." }); return; }
  try {
    await new Promise<void>((resolve, reject) => {
      // approveBuild resumes the rest of the run (it can take an hour): its gate check is what is waited for.
      const p = EZPipelineController.instance.approveBuild(d.bid!, { username: `${u.username} (phone)`, userId: u.id });
      p.catch(reject);
      setTimeout(resolve, 300);
    });
    res.json({ ok: true, message: "Approved. The run goes on." });
  } catch (e) {
    if (e instanceof ApprovalError) { res.status(e.code === "not_found" ? 404 : 409).json({ error: errorCode(e.code === "not_found" ? 404 : 409), message: e.message }); return; }
    res.status(500).json({ error: errorCode(500), message: e instanceof Error ? e.message : String(e) });
  }
});

router.get("/phone/update", authenticateToken, (req, res) => {
  if (!userOf(req).isAdmin) { res.status(403).json({ error: "admin_only", message: "Only an admin updates EZPipeline." }); return; }
  res.json({ desktop: startedByDesktop(), update: desktopLink.update });
});

router.post("/phone/update", authenticateToken, (req, res) => {
  if (!userOf(req).isAdmin) { res.status(403).json({ error: "admin_only", message: "Only an admin updates EZPipeline." }); return; }
  if (!startedByDesktop()) { res.status(409).json({ error: "not_self_updating", message: "This EZPipeline is not run by the desktop app: update it where it is hosted." }); return; }
  const u = desktopLink.update;
  if (!u || !["available", "ready", "failed", "downloading"].includes(u.phase)) {
    res.status(409).json({ error: errorCode(409), message: u?.phase === "manual" ? "This copy cannot update itself: download the new version on the computer." : "There is no update to install." });
    return;
  }
  desktopLink.askUpdate();
  res.status(202).json({ ok: true, message: "This computer downloads it, checks it, and restarts when no run is going." });
});

/** /pair for a code (iOS's Add to Home Screen takes the manifest the page names): the page, naming the code's manifest. */
export function pairPage(publicDir: string) {
  return (req: Request, res: Response, next: () => void) => {
    const code = typeof req.query.c === "string" && /^[A-Za-z0-9_-]{10,64}$/.test(req.query.c) ? req.query.c : null;
    if (!code) { next(); return; }
    try {
      const html = fs.readFileSync(path.join(publicDir, "index.html"), "utf8")
        .replace(/href="\/manifest\.webmanifest"/, `href="/api/phone/manifest.webmanifest?c=${code}"`);
      res.type("html").send(html);
    } catch { next(); }
  };
}

export default router;
