/**
 * Phone alerts (2.1.0, design f186): a run waits for you, fails, starts or succeeds;
 * EZPipeline has an update, or is back on a new one. Each paired phone that allowed
 * notifications gets the ones it asked for, about pipelines its person may see (and, for a
 * gate, may approve).
 *
 * An alert about a gate carries a short-lived token for that run alone, so Approve on the
 * notification works without the app open (POST /phone/act; the service worker has no
 * access to the sign-in).
 */
import jwt from "jsonwebtoken";
import { JWT_SECRET } from "../../config/secret.js";
import { DatabaseService } from "../Database.js";
import { onRunEvent, type RunEvent } from "../runEvents.js";
import { readSetup } from "../setup.js";
import Logger from "../../controllers/Logger.js";
import { isPersonGate } from "../gates.js";
import { phonesToAlert, setSubscription, vapidKeys, type Alerts, type Phone } from "./store.js";
import { sendPush, type PushSubscriptionJSON } from "./webpush.js";

/** Who the push services may contact about this sender (RFC 8292 `sub`): the instance's HTTPS address, else the project's. */
export function pushSubject(): string {
  try {
    const url = readSetup().instance.url;
    if (/^https:\/\//.test(url)) return url;
  } catch { /* not set up */ }
  return "https://ezpipeline.filefreak.page";
}

export interface Alert {
  title: string; body: string;
  /** Where a tap opens, on this instance. */
  url: string;
  /** Alerts with the same tag replace each other on the phone. */
  tag: string;
  actions?: Array<{ action: string; title: string }>;
  /** For an action: a token for this run alone (approve). */
  act?: string;
}

/** Send to these phones; a phone that unsubscribed is forgotten. Returns how many it reached. */
export async function sendAlert(phones: Array<Phone & { subscription: PushSubscriptionJSON }>, alert: (p: Phone) => Alert | null, urgency: "normal" | "high" = "normal"): Promise<number> {
  if (!phones.length) return 0;
  const keys = vapidKeys();
  const subject = pushSubject();
  let reached = 0;
  await Promise.all(phones.map(async (p) => {
    const a = alert(p);
    if (!a) return;
    const r = await sendPush(p.subscription, a, keys, { subject, urgency, ttl: urgency === "high" ? 24 * 3600 : 6 * 3600 });
    if (r.ok) reached++;
    else if (r.gone) setSubscription(p.id, null);
    else Logger.getInstance().warn(`Phone alert to ${p.name} failed (${r.status}): ${r.detail ?? ""}`);
  }));
  return reached;
}

/* ── Runs ───────────────────────────────────────────────────────────────── */

interface BuildRow { id: string; target: string; status: string; build_number: number; triggered_by: string | null; step_timings: string | null; error: string | null }
interface Deps {
  /** The pipeline's name and steps, by id. */
  pipeline: (id: string) => { name: string; steps: Array<{ name: string; type?: string }> } | null;
  /** May this person see (view) or approve (run) this pipeline? */
  may: (userId: number, pipelineId: string, what: "view" | "run") => boolean;
  username: (userId: number) => string | null;
}

/** What a gate other than an approval waits for, in an alert. */
const ASKS: Record<string, string> = {
  confirm: "It waits for you to type to go on",
  choice: "It waits for you to choose",
  mfa: "It waits for your authenticator code",
  passkey: "It waits for your passkey",
};

const KIND: Record<string, keyof Alerts | undefined> = { paused: "waiting", failed: "failed", success: "succeeded" };

/** What a run event alerts about, if anything. A run going again after its gate is not "started". */
export function kindOf(e: RunEvent): keyof Alerts | null {
  if (e.status === "running") return e.prior === null ? "started" : null;
  return KIND[e.status] ?? null;
}

/** The approval token in a gate's alert: this run, this person, this phone, a day. */
export function actToken(buildId: string, userId: number, phoneId: string): string {
  return jwt.sign({ scope: "phone-act", bid: buildId, uid: userId, pid: phoneId }, JWT_SECRET, { expiresIn: "24h" });
}

/** The alert for a run, as one person on one phone reads it (f186 ④). */
export function runAlert(kind: keyof Alerts, b: BuildRow, p: { name: string; steps: Array<{ name: string; type?: string }> }, me: string | null): Alert {
  const who = b.triggered_by && me && b.triggered_by === me ? "you" : b.triggered_by || "a schedule";
  const head = `${p.name} #${b.build_number}`;
  const url = `/runs/${b.id}`;
  if (kind === "waiting") {
    let timings: Record<string, { status?: string }> = {};
    try { timings = JSON.parse(b.step_timings ?? "{}") ?? {}; } catch { /* none */ }
    const at = p.steps.findIndex((s) => isPersonGate(s.type) && timings[s.name]?.status === "pending");
    const gate = at >= 0 ? p.steps[at] : undefined;
    // Only an approval approves from the lock screen; the others are answered on the run (f189).
    if (gate && gate.type !== "approval") {
      return { title: `${head} is waiting for you`, body: `${ASKS[gate.type as string] ?? "It waits for you"} at ${gate.name}. Started by ${who}.`, url, tag: `run-${b.id}`, actions: [{ action: "open", title: "Open" }] };
    }
    const next = at >= 0 ? p.steps[at + 1]?.name : undefined;
    return { title: `${head} is waiting for you`, body: `${next ? `Approve before ${next}. ` : "Approve to go on. "}Started by ${who}.`, url, tag: `run-${b.id}`, actions: [{ action: "approve", title: "Approve" }, { action: "open", title: "Open" }] };
  }
  if (kind === "failed") return { title: `${head} failed`, body: (b.error ?? "").split("\n")[0].slice(0, 140) || `Started by ${who}.`, url, tag: `run-${b.id}` };
  if (kind === "succeeded") return { title: `${head} succeeded`, body: `Started by ${who}.`, url, tag: `run-${b.id}` };
  return { title: `${head} started`, body: `Started by ${who}.`, url, tag: `run-${b.id}` };
}

/** Alert the phones about one run event. `wait`: a gate may be auto-approved at once, so look again first. */
export async function alertRun(e: RunEvent, deps: Deps, wait = 3000): Promise<number> {
  const kind = kindOf(e);
  if (!kind) return 0;
  const phones = phonesToAlert(kind);
  if (!phones.length) return 0;
  if (kind === "waiting" && wait > 0) await new Promise((r) => setTimeout(r, wait));
  const b = DatabaseService.getInstance().getDb().prepare("SELECT id, target, status, build_number, triggered_by, step_timings, error FROM builds WHERE id = ?").get(e.id) as BuildRow | undefined;
  if (!b || (kind === "waiting" && b.status !== "paused")) return 0;
  const p = deps.pipeline(b.target);
  if (!p) return 0;
  const reach = phones.filter((ph) => deps.may(ph.userId, b.target, kind === "waiting" ? "run" : "view"));
  return sendAlert(reach, (ph) => {
    const a = runAlert(kind, b, p, deps.username(ph.userId));
    return kind === "waiting" && a.actions?.some((x) => x.action === "approve") ? { ...a, act: actToken(b.id, ph.userId, ph.id) } : a;
  }, kind === "waiting" || kind === "failed" ? "high" : "normal");
}

/** Start alerting: once, at boot. */
export function startRunAlerts(deps: Deps): () => void {
  return onRunEvent((e) => {
    if (!kindOf(e)) return;
    void alertRun(e, deps).catch((err) => Logger.getInstance().warn(`Phone alerts for run ${e.id}: ${err instanceof Error ? err.message : String(err)}`));
  });
}

/* ── Updates ────────────────────────────────────────────────────────────── */

/** EZPipeline has an update (the desktop app said so), or is back on a new one: admins' phones that asked. */
export async function alertUpdate(what: { kind: "available"; version: string; current: string } | { kind: "updated"; version: string; from: string | null }, isAdmin: (userId: number) => boolean): Promise<number> {
  const phones = phonesToAlert("update").filter((p) => isAdmin(p.userId));
  return sendAlert(phones, () => what.kind === "available"
    ? { title: `EZPipeline ${what.version} is out`, body: `This computer has ${what.current}. Update it from here.`, url: "/more?update=1", tag: "ezp-update" }
    : { title: `EZPipeline is back, on ${what.version}`, body: what.from ? `Updated from ${what.from}.` : "Updated.", url: "/", tag: "ezp-update" });
}
