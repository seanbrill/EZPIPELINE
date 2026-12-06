/**
 * Webhooks (2.3.0, design f200; asked for by Mothership, which follows runs it starts and
 * shows gates in its own queue). A person's webhook is an address EZPipeline posts to when
 * one of their runs starts, waits at a gate, or finishes:
 *
 *   POST <url>
 *   Content-Type: application/json
 *   X-EZP-Event: run.finished
 *   X-EZP-Delivery: <uuid, the same on every try>
 *   X-EZP-Signature: sha256=<HMAC-SHA256 of the body, keyed with the webhook's secret>
 *
 *   { "event": "run.finished", "delivery": "…", "sentAt": "…", "run": { id, pipeline, … } }
 *
 * WHAT IT HEARS. Runs of pipelines its person may see, checked at each event, and only the
 * ones it lists when it lists some. One a token made also needs that token alive and able to
 * see runs: revoking the token deletes the webhook (ON DELETE CASCADE), and narrowing it
 * silences it.
 *
 * WHO SEES IT. Its person, signed in, sees all of theirs. A token sees and changes only the
 * ones it made: an address is often a credential (a chat's incoming-hook URL), and a token
 * made to read runs has no business reading the person's other ones. The events come from the same place phone alerts do (services/runEvents.ts),
 * so the two cannot disagree about what happened.
 *
 * ONCE. run.started and run.finished are sent once per run and webhook, even if a status is
 * written twice; run.waiting_approval once per pause, a run may wait at several gates. An
 * approval that a watch passes by itself (the run's auto_approve) is not "waiting", and is not
 * sent. Any other pause is sent at once, however soon someone answers it: one approved a
 * second later still waited.
 *
 * TRIES. A 2xx answer is delivered. Anything else, or no answer in 10 s, is tried again after
 * 10 s, 30 s, 1, 2, 5 and 10 minutes, then every 15, until an hour has gone. Each try sends the
 * same bytes, so the delivery id lets a receiver drop a repeat. Deliveries live in the database,
 * so a restart picks up where it was. The last 50 per webhook are kept, for 7 days.
 *
 * WHERE IT MAY POINT. http or https; redirects are not followed and only the status is kept,
 * so it is no way to read another server's pages. Link-local addresses (169.254.x.x, fe80::,
 * where clouds keep their metadata service) are refused, checked on the address a name
 * resolves to when connecting, not only on the name. Loopback and private addresses are
 * allowed: the receiver is often on the same machine or network (Mothership beside the
 * desktop app).
 */
import crypto from "crypto";
import dns from "dns";
import http from "http";
import https from "https";
import net from "net";
import { JWT_SECRET } from "../config/secret.js";
import Logger from "../controllers/Logger.js";
import { DatabaseService } from "./Database.js";
import { grantOf, type ApiTokenRow } from "./apiTokens.js";
import { isPersonGate } from "./gates.js";
import { onRunEvent, type RunEvent } from "./runEvents.js";
import { readSetup } from "./setup.js";
import { allows } from "./tokenScopes.js";
import { runningVersion } from "./version.js";

export const EVENTS = ["run.finished", "run.waiting_approval", "run.started"] as const;
export type WebhookEvent = (typeof EVENTS)[number];
/** For the Add dialog and api_reference: what each event means. */
export const EVENT_INFO: Array<{ id: WebhookEvent; label: string; desc: string }> = [
  { id: "run.finished", label: "Finishes", desc: "Succeeded, failed or stopped" },
  { id: "run.waiting_approval", label: "Waits at a gate", desc: "An approval, or a gate a person answers" },
  { id: "run.started", label: "Starts", desc: "A new run, however it was started" },
];

const MAX_HOOKS = 20;
const KEEP = 50;
const KEEP_DAYS = 7;
const TIMEOUT_MS = 10_000;
/** Seconds to wait after the first, second, … try; then every 15 minutes. */
export const RETRY_S = [10, 30, 60, 120, 300, 600];
export const GIVE_UP_MS = 3_600_000;

const db = () => DatabaseService.getInstance().getDb();
const bad = (m: string) => Object.assign(new Error(m), { status: 400 });

/* ── The secret ──────────────────────────────────────────────────────────── */

export const SECRET_PREFIX = "whsec_";
export const newSecret = () => SECRET_PREFIX + crypto.randomBytes(32).toString("base64url");

// Kept sealed with a key derived from JWT_SECRET (as mail and sign-in secrets are): a copy of
// the database alone cannot sign a delivery. It has to be readable, unlike a token's hash,
// because each delivery is signed with it.
const key = () => Buffer.from(crypto.hkdfSync("sha256", JWT_SECRET, "ezpipeline-webhooks", "webhook-secret-v1", 32));

export function seal(plain: string): string {
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv("aes-256-gcm", key(), iv);
  const body = Buffer.concat([c.update(plain, "utf8"), c.final()]);
  return `whk:v1:${iv.toString("base64")}:${c.getAuthTag().toString("base64")}:${body.toString("base64")}`;
}

/** The secret, or null when it cannot be read (JWT_SECRET changed): make a new one. */
export function unseal(stored: string): string | null {
  const [a, b, iv, tag, body] = stored.split(":");
  if (a !== "whk" || b !== "v1" || !iv || !tag || !body) return null;
  try {
    const d = crypto.createDecipheriv("aes-256-gcm", key(), Buffer.from(iv, "base64"));
    d.setAuthTag(Buffer.from(tag, "base64"));
    return Buffer.concat([d.update(Buffer.from(body, "base64")), d.final()]).toString("utf8");
  } catch { return null; }
}

/** X-EZP-Signature: "sha256=" and the hex HMAC-SHA256 of the body, keyed with the whole secret (whsec_ and all). */
export function sign(body: string, secret: string): string {
  return `sha256=${crypto.createHmac("sha256", secret).update(body, "utf8").digest("hex")}`;
}

/** What a receiver does: the signature matches this body and secret. Constant time. */
export function verify(body: string, secret: string, header: string | null | undefined): boolean {
  const want = Buffer.from(sign(body, secret));
  const got = Buffer.from(String(header ?? ""));
  return got.length === want.length && crypto.timingSafeEqual(got, want);
}

/* ── Where it may point ─────────────────────────────────────────────────── */

/** Why an IP address is refused, or null. Link-local is where clouds keep their metadata service. */
export function refusedAddress(ip: string): string | null {
  const a = ip.replace(/^\[|\]$/g, "").toLowerCase();
  const v4 = net.isIPv4(a) ? a : /^::ffff:(\d+\.\d+\.\d+\.\d+)$/.exec(a)?.[1] ?? null;
  if (v4) {
    const [x, y] = v4.split(".").map(Number);
    if (x === 169 && y === 254) return "a link-local address (where clouds keep their metadata service)";
    if (x === 0) return "an address nothing answers at (0.x.x.x)";
    return null;
  }
  if (net.isIPv6(a)) {
    if (/^fe[89ab][0-9a-f]?:/.test(a)) return "a link-local address (fe80::)";
    if (a === "::") return "an address nothing answers at (::)";
    if (a === "fd00:ec2::254") return "the cloud metadata service";
  }
  return null;
}

/** A webhook's address, checked: http or https, no password in it, not a refused address. */
export function checkUrl(raw: unknown): string {
  const s = typeof raw === "string" ? raw.trim() : "";
  if (!s) throw bad("Give the address to post to.");
  if (s.length > 2000) throw bad("That address is too long.");
  let u: URL;
  try { u = new URL(s); } catch { throw bad("That is not an address: it starts with https:// or http://."); }
  if (u.protocol !== "https:" && u.protocol !== "http:") throw bad("A webhook posts over https or http.");
  if (u.username || u.password) throw bad("Leave the user and password out of the address: the signature says it came from here.");
  const why = net.isIP(u.hostname.replace(/^\[|\]$/g, "")) ? refusedAddress(u.hostname) : null;
  if (why) throw bad(`That address is refused: ${why}.`);
  return u.toString();
}

/** The lookup each delivery connects with: a name that resolves to a refused address fails here. */
function guardedLookup(hostname: string, options: dns.LookupOptions, cb: (...a: any[]) => void): void {
  dns.lookup(hostname, options, (err, address: any, family?: number) => {
    if (err) { cb(err); return; }
    const list: Array<{ address: string }> = Array.isArray(address) ? address : [{ address }];
    const no = list.map((x) => refusedAddress(x.address)).find(Boolean);
    if (no) { cb(Object.assign(new Error(`That address is refused: ${hostname} is ${no}.`), { code: "EZP_REFUSED" })); return; }
    if (Array.isArray(address)) cb(null, address); else cb(null, address, family);
  });
}

/* ── Retries ────────────────────────────────────────────────────────────── */

/** When to try again after `tries` tries, or null once the hour is up. Times in ms. */
export function nextTry(createdAt: number, tries: number, now: number): number | null {
  const at = now + (RETRY_S[tries - 1] ?? 900) * 1000;
  return at - createdAt > GIVE_UP_MS ? null : at;
}

/* ── What is sent ───────────────────────────────────────────────────────── */

/** The event a run's status change is, if any. A run going on after its gate is not "started". */
export function eventOf(e: RunEvent): WebhookEvent | null {
  if (e.status === "running") return e.prior === null ? "run.started" : null;
  if (e.status === "paused") return "run.waiting_approval";
  if (e.status === "success" || e.status === "failed" || e.status === "aborted" || e.status === "error") return "run.finished";
  return null;
}

export interface BuildRow {
  id: string; target: string; status: string; build_number: number; started_at: string | null; ended_at: string | null;
  error: string | null; step_timings: string | null; triggered_by: string | null; trigger_via: string | null;
  commit_sha: string | null; commits: string | null; auto_approve?: number | null;
}
export interface PipelineInfo { name: string; group?: string; steps: Array<{ name: string; type?: string }> }

const BUILD_COLS = "id, target, status, build_number, started_at, ended_at, error, step_timings, triggered_by, trigger_via, commit_sha, commits, auto_approve";
const iso = (s: string | null) => (s ? new Date(s + (/[zZ]|[+-]\d\d:?\d\d$/.test(s) ? "" : "Z")).toISOString() : null);

/** The run, as every event tells it. */
export function runPayload(event: WebhookEvent, b: BuildRow, p: PipelineInfo, base: string | null) {
  let commits: Array<{ sha?: string; subject?: string }> = [];
  try { commits = JSON.parse(b.commits ?? "[]") ?? []; } catch { /* none */ }
  const status = event === "run.started" ? "running" : event === "run.waiting_approval" ? "waiting" : b.status === "error" ? "failed" : b.status;
  const run: Record<string, unknown> = {
    id: b.id, pipeline: p.name, pipelineId: b.target, group: p.group ?? null, number: b.build_number, status,
    commit: b.commit_sha ?? commits[0]?.sha ?? null, commitMessage: commits[0]?.subject ?? null,
    startedAt: iso(b.started_at), finishedAt: event === "run.finished" ? iso(b.ended_at) ?? new Date().toISOString() : null,
    triggeredBy: b.triggered_by ?? null, via: b.trigger_via ?? null,
    url: base ? `${base}/runs/${b.id}` : null,
  };
  if (event === "run.waiting_approval") {
    let timings: Record<string, { status?: string }> = {};
    try { timings = JSON.parse(b.step_timings ?? "{}") ?? {}; } catch { /* none */ }
    const gate = p.steps.find((s) => (s.type === "approval" || isPersonGate(s.type)) && timings[s.name]?.status === "pending");
    run.waitingAt = gate ? { step: gate.name, kind: gate.type } : null;
  }
  if (status === "failed" && b.error) run.error = b.error.split("\n")[0].slice(0, 300);
  return run;
}

/** Where this instance answers, for a run's link: Settings › General › Public URL. */
function baseUrl(): string | null {
  try { return readSetup().instance.url || null; } catch { return null; }
}

/* ── The webhooks ───────────────────────────────────────────────────────── */

interface HookRow { id: number; user_id: number; token_id: number | null; url: string; events: string; pipelines: string | null; secret: string; enabled: number; created_at: string }
interface DeliveryRow { id: string; webhook_id: number; event: string; run_id: string | null; body: string; created_at: string; state: "pending" | "delivered" | "failed"; attempts: number; next_at: string | null; last_at: string | null; last_status: number | null; last_error: string | null; last_ms: number | null }

const parseList = (s: string | null): string[] | null => { if (s == null) return null; try { const v = JSON.parse(s); return Array.isArray(v) ? v.map(String) : null; } catch { return null; } };

export function deliveryView(d: DeliveryRow) {
  let run: Record<string, unknown> | null = null;
  try {
    const r = JSON.parse(d.body)?.run;
    if (r) run = { pipeline: r.pipeline, pipelineId: r.pipelineId, number: r.number, status: r.status, commit: r.commit, waitingAt: r.waitingAt ?? undefined };
  } catch { /* not ours to read */ }
  return { id: d.id, event: d.event, runId: d.run_id, run, createdAt: d.created_at, state: d.state, attempts: d.attempts, nextAt: d.next_at, lastAt: d.last_at, status: d.last_status, error: d.last_error, ms: d.last_ms };
}
export type DeliveryView = ReturnType<typeof deliveryView>;

function view(h: HookRow) {
  const token = h.token_id ? (db().prepare("SELECT name, last4 FROM api_tokens WHERE id = ?").get(h.token_id) as { name: string; last4: string } | undefined) : undefined;
  const last = db().prepare("SELECT * FROM webhook_deliveries WHERE webhook_id = ? ORDER BY COALESCE(last_at, created_at) DESC LIMIT 1").get(h.id) as DeliveryRow | undefined;
  return {
    id: h.id, url: h.url, events: parseList(h.events) ?? [], pipelines: parseList(h.pipelines), enabled: h.enabled === 1, createdAt: h.created_at,
    madeBy: h.token_id ? { tokenId: h.token_id, name: token?.name ?? null, last4: token?.last4 ?? null } : null,
    last: last ? deliveryView(last) : null,
  };
}
export type WebhookView = ReturnType<typeof view>;

function parseEvents(v: unknown): WebhookEvent[] {
  if (!Array.isArray(v) || !v.length) throw bad(`Say which events: ${EVENTS.join(", ")}.`);
  const out = [...new Set(v.map(String))];
  const unknown = out.find((e) => !(EVENTS as readonly string[]).includes(e));
  if (unknown) throw bad(`"${unknown}" is not an event. They are ${EVENTS.join(", ")}.`);
  return out as WebhookEvent[];
}

function parsePipelines(v: unknown): string[] | null {
  if (v == null) return null;
  if (!Array.isArray(v)) throw bad("pipelines is a list of pipeline ids, or left out for every pipeline you may see.");
  const out = [...new Set(v.map((x) => String(x).trim()).filter(Boolean))];
  if (!out.length) throw bad("Choose at least one pipeline, or leave pipelines out for every one you may see.");
  if (out.length > 200 || out.some((x) => x.length > 200)) throw bad("That is too many pipelines.");
  return out;
}

/** Whose: a person, and the token asking for them if a token is (it reaches only its own). */
export interface Who { userId: number; tokenId?: number | null }
const mine = (w: Who) => (w.tokenId ? { sql: " AND token_id = ?", args: [w.tokenId] } : { sql: "", args: [] as number[] });
const own = (w: Who, id: number) => { const m = mine(w); return db().prepare(`SELECT * FROM webhooks WHERE id = ? AND user_id = ?${m.sql}`).get(id, w.userId, ...m.args) as HookRow | undefined; };

export function listWebhooks(w: Who): WebhookView[] {
  const m = mine(w);
  return (db().prepare(`SELECT * FROM webhooks WHERE user_id = ?${m.sql} ORDER BY created_at DESC, id DESC`).all(w.userId, ...m.args) as HookRow[]).map(view);
}

/** A new webhook, and its secret: the one time it is shown. `tokenId`: the token that made it, if one did. */
export function createWebhook(w: Who, body: { url?: unknown; events?: unknown; pipelines?: unknown }): { webhook: WebhookView; secret: string } {
  const { userId } = w;
  const tokenId = w.tokenId ?? null;
  const url = checkUrl(body.url);
  const events = parseEvents(body.events ?? ["run.finished"]);
  const pipelines = parsePipelines(body.pipelines);
  const n = (db().prepare("SELECT COUNT(*) n FROM webhooks WHERE user_id = ?").get(userId) as { n: number }).n;
  if (n >= MAX_HOOKS) throw bad(`You have ${MAX_HOOKS} webhooks. Delete one first.`);
  const secret = newSecret();
  const info = db().prepare("INSERT INTO webhooks (user_id, token_id, url, events, pipelines, secret, enabled, created_at) VALUES (?, ?, ?, ?, ?, ?, 1, ?)")
    .run(userId, tokenId, url, JSON.stringify(events), pipelines ? JSON.stringify(pipelines) : null, seal(secret), new Date().toISOString());
  return { webhook: view(own(w, Number(info.lastInsertRowid))!), secret };
}

/** Change one: its address, events, pipelines, on or off, or a new secret (returned once). */
export function updateWebhook(w: Who, id: number, body: { url?: unknown; events?: unknown; pipelines?: unknown; enabled?: unknown; newSecret?: unknown }): { webhook: WebhookView; secret?: string } | null {
  const h = own(w, id);
  if (!h) return null;
  const sets: string[] = [];
  const vals: unknown[] = [];
  if (body.url !== undefined) { sets.push("url = ?"); vals.push(checkUrl(body.url)); }
  if (body.events !== undefined) { sets.push("events = ?"); vals.push(JSON.stringify(parseEvents(body.events))); }
  if (body.pipelines !== undefined) { const p = parsePipelines(body.pipelines); sets.push("pipelines = ?"); vals.push(p ? JSON.stringify(p) : null); }
  if (body.enabled !== undefined) { sets.push("enabled = ?"); vals.push(body.enabled ? 1 : 0); }
  let secret: string | undefined;
  if (body.newSecret === true) { secret = newSecret(); sets.push("secret = ?"); vals.push(seal(secret)); }
  if (!sets.length) throw bad("Say what to change: url, events, pipelines, enabled or newSecret.");
  db().prepare(`UPDATE webhooks SET ${sets.join(", ")} WHERE id = ?`).run(...vals, id);
  // Turned off: what was still being tried stops.
  if (body.enabled !== undefined && !body.enabled) {
    db().prepare("UPDATE webhook_deliveries SET state = 'failed', next_at = NULL, last_error = COALESCE(last_error, 'Not sent: the webhook was turned off.') WHERE webhook_id = ? AND state = 'pending'").run(id);
  }
  return { webhook: view(own(w, id)!), ...(secret ? { secret } : {}) };
}

export function deleteWebhook(w: Who, id: number): boolean {
  if (!own(w, id)) return false;
  return db().prepare("DELETE FROM webhooks WHERE id = ?").run(id).changes > 0;
}

export function listDeliveries(w: Who, id: number): DeliveryView[] | null {
  if (!own(w, id)) return null;
  return (db().prepare("SELECT * FROM webhook_deliveries WHERE webhook_id = ? ORDER BY created_at DESC LIMIT ?").all(id, KEEP) as DeliveryRow[]).map(deliveryView);
}

/* ── Delivering ─────────────────────────────────────────────────────────── */

export interface Deps {
  pipeline: (id: string) => PipelineInfo | null;
  /** May this person see this pipeline? */
  may: (userId: number, pipelineId: string) => boolean;
}
let deps: Deps | null = null;

/** Post once. Never throws: what happened, for the delivery's row. */
export function post(url: string, body: string, headers: Record<string, string>, timeoutMs = TIMEOUT_MS): Promise<{ status: number | null; error: string | null; ms: number }> {
  const started = Date.now();
  return new Promise((resolve) => {
    let done = false;
    const finish = (status: number | null, error: string | null) => { if (!done) { done = true; resolve({ status, error, ms: Date.now() - started }); } };
    let u: URL;
    try { u = new URL(url); } catch { finish(null, "Not an address."); return; }
    const literal = u.hostname.replace(/^\[|\]$/g, "");
    const no = net.isIP(literal) ? refusedAddress(literal) : null;
    if (no) { finish(null, `That address is refused: ${no}.`); return; }
    const mod = u.protocol === "https:" ? https : http;
    try {
      const req = mod.request(u, {
        method: "POST",
        headers: { ...headers, "Content-Type": "application/json", "Content-Length": String(Buffer.byteLength(body)), "User-Agent": `EZPipeline-Webhooks/${runningVersion()}` },
        lookup: guardedLookup as any,
        timeout: timeoutMs,
      }, (res) => {
        const status = res.statusCode ?? 0;
        res.resume();
        finish(status, status >= 200 && status < 300 ? null : status >= 300 && status < 400 ? `${status}: it redirects, and redirects are not followed` : `${status}${res.statusMessage ? ` ${res.statusMessage}` : ""}`);
      });
      req.on("timeout", () => { req.destroy(Object.assign(new Error("timeout"), { code: "EZP_TIMEOUT" })); });
      req.on("error", (e: NodeJS.ErrnoException) => finish(null, errorText(e, timeoutMs)));
      req.end(body);
    } catch (e) { finish(null, errorText(e as NodeJS.ErrnoException, timeoutMs)); }
  });
}

function errorText(e: NodeJS.ErrnoException, timeoutMs: number): string {
  switch (e.code) {
    case "EZP_TIMEOUT": return `No answer in ${Math.round(timeoutMs / 1000)} s`;
    case "EZP_REFUSED": return e.message;
    case "ECONNREFUSED": return "Connection refused: nothing listens there";
    case "ENOTFOUND": case "EAI_AGAIN": return "No such host";
    case "ECONNRESET": return "The connection was closed";
    case "EHOSTUNREACH": case "ENETUNREACH": return "That host cannot be reached";
    default:
      if (e.code && /CERT|SSL|TLS|SELF_SIGNED/.test(e.code)) return `Its certificate was refused (${e.code})`;
      return e.message || "It could not be sent";
  }
}

/** Send one delivery now, and write what happened. Pings are tried once. */
async function attempt(d: DeliveryRow): Promise<void> {
  const h = db().prepare("SELECT * FROM webhooks WHERE id = ?").get(d.webhook_id) as HookRow | undefined;
  const now = () => new Date().toISOString();
  const end = (error: string) => db().prepare("UPDATE webhook_deliveries SET state = 'failed', next_at = NULL, last_at = ?, last_error = ? WHERE id = ?").run(now(), error, d.id);
  if (!h) return;
  if (!h.enabled && d.event !== "ping") { end("Not sent: the webhook is turned off."); return; }
  const secret = unseal(h.secret);
  if (!secret) { end("Its secret cannot be read (the server's JWT_SECRET changed): make a new one in Settings › Webhooks."); return; }
  const tries = d.attempts + 1;
  const r = await post(h.url, d.body, {
    "X-EZP-Event": d.event, "X-EZP-Delivery": d.id, "X-EZP-Attempt": String(tries), "X-EZP-Signature": sign(d.body, secret),
  });
  const ok = r.status != null && r.status >= 200 && r.status < 300;
  const next = ok || d.event === "ping" ? null : nextTry(Date.parse(d.created_at), tries, Date.now());
  db().prepare("UPDATE webhook_deliveries SET state = ?, attempts = ?, next_at = ?, last_at = ?, last_status = ?, last_error = ?, last_ms = ? WHERE id = ?")
    .run(ok ? "delivered" : next ? "pending" : "failed", tries, next ? new Date(next).toISOString() : null, now(), r.status, r.error, r.ms, d.id);
}

let pumping = false;
/** Send what is due. One pass at a time; a full pass goes again at once. */
async function pump(): Promise<void> {
  if (pumping) return;
  pumping = true;
  let full = false;
  try {
    const due = db().prepare("SELECT * FROM webhook_deliveries WHERE state = 'pending' AND next_at <= ? ORDER BY next_at LIMIT 20").all(new Date().toISOString()) as DeliveryRow[];
    full = due.length === 20;
    await Promise.all(due.map((d) => attempt(d).catch((e) => Logger.getInstance().warn(`Webhook delivery ${d.id}: ${e instanceof Error ? e.message : String(e)}`))));
  } catch (e) {
    Logger.getInstance().warn(`Webhooks: ${e instanceof Error ? e.message : String(e)}`);
  } finally {
    pumping = false;
  }
  if (full) setImmediate(() => void pump());
}

function prune(webhookId?: number): void {
  const d = db();
  if (webhookId != null) {
    d.prepare(`DELETE FROM webhook_deliveries WHERE webhook_id = ? AND state != 'pending' AND id IN (SELECT id FROM webhook_deliveries WHERE webhook_id = ? ORDER BY created_at DESC LIMIT -1 OFFSET ${KEEP})`).run(webhookId, webhookId);
    return;
  }
  d.prepare("DELETE FROM webhook_deliveries WHERE state != 'pending' AND created_at < ?").run(new Date(Date.now() - KEEP_DAYS * 86400_000).toISOString());
}

/** Write a delivery. `hold`: not before then (ms from now), when it is about to be sent by hand. */
function enqueue(webhookId: number, event: string, runId: string | null, payload: Record<string, unknown>, hold = 0): DeliveryRow {
  const id = crypto.randomUUID();
  const created = new Date().toISOString();
  const body = JSON.stringify({ event, delivery: id, sentAt: created, ...payload });
  db().prepare("INSERT INTO webhook_deliveries (id, webhook_id, event, run_id, body, created_at, state, attempts, next_at) VALUES (?, ?, ?, ?, ?, ?, 'pending', 0, ?)")
    .run(id, webhookId, event, runId, body, created, new Date(Date.now() + hold).toISOString());
  prune(webhookId);
  return db().prepare("SELECT * FROM webhook_deliveries WHERE id = ?").get(id) as DeliveryRow;
}

/** May this webhook hear about this pipeline now? Its person may see it; a token that made it still may see runs. */
function hears(h: HookRow, target: string): boolean {
  const only = parseList(h.pipelines);
  if (only && !only.includes(target)) return false;
  if (!deps?.may(h.user_id, target)) return false;
  if (h.token_id) {
    const t = db().prepare("SELECT level, scopes, expires_at FROM api_tokens WHERE id = ?").get(h.token_id) as Pick<ApiTokenRow, "level" | "scopes" | "expires_at"> | undefined;
    if (!t) return false;
    if (t.expires_at && Date.parse(t.expires_at) < Date.now()) return false;
    if (!allows(grantOf(t), "runs", 1)) return false;
  }
  return true;
}

/** A run changed: write a delivery for each webhook that hears about it. */
export async function onRun(e: RunEvent): Promise<number> {
  const event = eventOf(e);
  if (!event || !deps) return 0;
  const hooks = (db().prepare("SELECT * FROM webhooks WHERE enabled = 1").all() as HookRow[]).filter((h) => (parseList(h.events) ?? []).includes(event));
  if (!hooks.length) return 0;
  // A new run's row is written first and how it was started (via) just after, in the same turn.
  if (event === "run.started") await new Promise((r) => setImmediate(r));
  const b = db().prepare(`SELECT ${BUILD_COLS} FROM builds WHERE id = ?`).get(e.id) as BuildRow | undefined;
  if (!b || (event === "run.waiting_approval" && b.status !== "paused")) return 0;
  const p = deps.pipeline(b.target);
  if (!p) return 0;
  const run = runPayload(event, b, p, baseUrl());
  // A watch that passes approvals by itself does so now: nobody waits.
  if (event === "run.waiting_approval" && b.auto_approve === 1 && (run.waitingAt as { kind?: string } | null)?.kind === "approval") return 0;
  let n = 0;
  for (const h of hooks) {
    if (!hears(h, b.target)) continue;
    // Started and finished: once a run, whatever is written twice.
    if (event !== "run.waiting_approval" && db().prepare("SELECT 1 FROM webhook_deliveries WHERE webhook_id = ? AND run_id = ? AND event = ?").get(h.id, b.id, event)) continue;
    enqueue(h.id, event, b.id, { run });
    n++;
  }
  if (n) void pump();
  return n;
}

/** Send a test now (event "ping"), once, and say what came back. */
export async function sendTest(w: Who, id: number): Promise<DeliveryView | null> {
  const h = own(w, id);
  if (!h) return null;
  const d = enqueue(h.id, "ping", null, { webhook: { id: h.id, events: parseList(h.events) ?? [] }, hint: "A test from Settings › Webhooks. Check X-EZP-Signature with this webhook's secret." }, 60_000);
  await attempt(d);
  return deliveryView(db().prepare("SELECT * FROM webhook_deliveries WHERE id = ?").get(d.id) as DeliveryRow);
}

/** Send a delivery again, now, with its hour of tries started over. The same id and bytes, so a receiver can tell. */
export async function redeliver(w: Who, id: number, deliveryId: string): Promise<DeliveryView | null> {
  if (!own(w, id)) return null;
  const now = Date.now();
  const n = db().prepare("UPDATE webhook_deliveries SET state = 'pending', attempts = 0, created_at = ?, next_at = ? WHERE id = ? AND webhook_id = ?")
    .run(new Date(now).toISOString(), new Date(now + 60_000).toISOString(), deliveryId, id).changes;
  if (!n) return null;
  await attempt(db().prepare("SELECT * FROM webhook_deliveries WHERE id = ?").get(deliveryId) as DeliveryRow);
  return deliveryView(db().prepare("SELECT * FROM webhook_deliveries WHERE id = ?").get(deliveryId) as DeliveryRow);
}

/** Start: once, at boot. Returns a stop, for tests. */
export function startWebhooks(d: Deps): () => void {
  deps = d;
  const off = onRunEvent((e) => {
    if (!eventOf(e)) return;
    void onRun(e).catch((err) => Logger.getInstance().warn(`Webhooks for run ${e.id}: ${err instanceof Error ? err.message : String(err)}`));
  });
  const tick = setInterval(() => void pump(), 5000);
  const daily = setInterval(() => { try { prune(); } catch { /* next time */ } }, 3600_000);
  tick.unref(); daily.unref();
  try { prune(); } catch { /* next time */ }
  void pump();
  return () => { off(); clearInterval(tick); clearInterval(daily); deps = null; };
}
