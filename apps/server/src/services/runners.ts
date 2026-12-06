/**
 * Runners (2.4.0, design f201): computers that run whole pipelines for this server, natively,
 * as the person who turned them on. The first is the desktop app (apps/desktop/electron/
 * runner.mjs): Settings › Where it runs › Run pipelines on this Mac.
 *
 * A runner calls out; nothing calls in. It asks for work (POST /runner/poll, held open up to
 * POLL_MS), sends a command's output as it comes (…/output) and says when it is done (…/done).
 * The engine (EZPipelineController) stays here: gates, logs, variables, provenance. What it
 * hands a runner is what has to happen where the files are:
 *
 *   prepare   the run's folder there: emptied unless a run carries on, the resources written in
 *   exec      one command, in a shell, in a folder, with the run's variables; its output back
 *   abort     stop a command: its process group, SIGTERM, then SIGKILL
 *   commits   the commits in the folder's repository, for the run's provenance
 *
 * A computer with no poll open, that has not asked in a few seconds, is away. A run whose computer is away
 * or turned off waits (EZPipelineController), and an op it was given fails once the computer
 * has said nothing for LOST_MS.
 *
 * A runner's secret is shown once, kept as a hash here, and proves only that this is that
 * computer: what runs there is what an admin set to run there (pipeline_runners).
 */
import crypto from "crypto";
import fs from "fs";
import path from "path";
import { DatabaseService } from "./Database.js";

const db = () => DatabaseService.getInstance().getDb();
const nowIso = () => new Date().toISOString();

/**
 * A runner always has a poll open here, held up to POLL_MS and asked again at once. So it is
 * ready while one is open, or it asked within GRACE_MS (between two polls); otherwise it is
 * away: its app quit (the request closed) or the computer sleeps (the poll ran out, no other).
 */
export const POLL_MS = 25_000;
const GRACE_MS = 10_000;
/** An op nobody picked up in this long goes back: the computer went away just as it was given it. */
export const PICKUP_MS = 45_000;
/** An op fails when its computer has said nothing for this long (asleep, closed, gone). */
export const LOST_MS = 5 * 60_000;
/** An op handed out and never mentioned again (lost on the way) is handed out again after this. */
const RESEND_MS = 30_000;
/** How long a run waits for its computer before it stops, and how often it looks. */
export const RUNNER_WAIT_MS = 60 * 60_000;
export const RUNNER_WAIT_TICK_MS = 1000;
/** What a run's resources may weigh, sent to its computer: a file, and all of them. */
const FILE_MAX = 10 * 1024 ** 2, FILES_MAX = 40 * 1024 ** 2;

export interface RunnerRow {
  id: string; name: string; user_id: number; secret_hash: string;
  os: string | null; arch: string | null; app_version: string | null;
  enabled: number; created_at: string; last_seen_at: string | null;
}

export type RunnerState = "ready" | "off" | "away" | "gone";

export interface RunnerView {
  id: string; name: string; os: string | null; arch: string | null; appVersion: string | null;
  enabled: boolean; state: Exclude<RunnerState, "gone">; busy: number;
  owner: { id: number; username: string | null };
  createdAt: string; lastSeenAt: string | null; lastRanAt: string | null;
  pipelines: string[];
}

const fail = (status: number, message: string) => Object.assign(new Error(message), { status });
const hash = (s: string) => crypto.createHash("sha256").update(s).digest("hex");
const short = (v: unknown, n: number) => (typeof v === "string" && v.trim() ? v.trim().slice(0, n) : null);

// ── The store ──────────────────────────────────────────────────────────────

export function getRunner(id: string): RunnerRow | null {
  return (db().prepare("SELECT * FROM runners WHERE id = ?").get(id) as RunnerRow | undefined) ?? null;
}

/** The runner a secret belongs to, or null. Only its hash is kept. */
export function runnerBySecret(secret: string): RunnerRow | null {
  if (!/^ezr_[A-Za-z0-9_-]{30,}$/.test(secret)) return null;
  return (db().prepare("SELECT * FROM runners WHERE secret_hash = ?").get(hash(secret)) as RunnerRow | undefined) ?? null;
}

/** This computer, for this person: a new runner and its secret (shown once, to the app). */
export function createRunner(userId: number, body: Record<string, unknown>): { runner: RunnerView; secret: string } {
  const name = short(body.name, 80);
  if (!name) throw fail(400, "Name this computer.");
  const id = crypto.randomUUID();
  const secret = `ezr_${crypto.randomBytes(32).toString("base64url")}`;
  db().prepare(`INSERT INTO runners (id, name, user_id, secret_hash, os, arch, app_version, enabled, created_at)
                VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?)`)
    .run(id, name, userId, hash(secret), short(body.os, 20), short(body.arch, 20), short(body.appVersion, 40), nowIso());
  return { runner: viewOf(getRunner(id)!), secret };
}

export function updateRunner(id: string, body: Record<string, unknown>): RunnerView | null {
  const r = getRunner(id);
  if (!r) return null;
  if (body.name !== undefined) {
    const name = short(body.name, 80);
    if (!name) throw fail(400, "Name this computer.");
    db().prepare("UPDATE runners SET name = ? WHERE id = ?").run(name, id);
  }
  if (body.enabled !== undefined) db().prepare("UPDATE runners SET enabled = ? WHERE id = ?").run(body.enabled ? 1 : 0, id);
  return viewOf(getRunner(id)!);
}

/** Forget a computer. Its pipelines keep saying they run there, so they wait and say why, rather than run here. */
export function deleteRunner(id: string): boolean {
  const gone = db().prepare("DELETE FROM runners WHERE id = ?").run(id).changes > 0;
  if (gone) {
    queues.delete(id);
    waiting.get(id)?.([]);
    waiting.delete(id);
    for (const [opId, p] of pending) if (p.runnerId === id) { pending.delete(opId); p.reject(new Error("This computer was removed from the runners.")); }
  }
  return gone;
}

export function listRunners(): RunnerRow[] {
  return db().prepare("SELECT * FROM runners ORDER BY created_at").all() as RunnerRow[];
}

/** Where pipelines run: pipeline id → runner id, for those that do not run here. */
export function placements(): Map<string, string> {
  const rows = db().prepare("SELECT pipeline_id, runner_id FROM pipeline_runners").all() as Array<{ pipeline_id: string; runner_id: string }>;
  return new Map(rows.map((r) => [r.pipeline_id, r.runner_id]));
}

/** The computer a pipeline runs on: its id, and its row while it still exists. Null: on this server. */
export function placementOf(pipelineId: string): { runnerId: string; runner: RunnerRow | null } | null {
  const row = db().prepare("SELECT runner_id FROM pipeline_runners WHERE pipeline_id = ?").get(pipelineId) as { runner_id: string } | undefined;
  return row ? { runnerId: row.runner_id, runner: getRunner(row.runner_id) } : null;
}

/** Run a pipeline on a computer, or here again (null). Admins only: the route checks. */
export function setPlacement(pipelineId: string, runnerId: string | null, by: number): void {
  if (runnerId === null) { db().prepare("DELETE FROM pipeline_runners WHERE pipeline_id = ?").run(pipelineId); return; }
  if (!getRunner(runnerId)) throw fail(404, "No such computer.");
  db().prepare(`INSERT INTO pipeline_runners (pipeline_id, runner_id, set_by, set_at) VALUES (?, ?, ?, ?)
                ON CONFLICT(pipeline_id) DO UPDATE SET runner_id = excluded.runner_id, set_by = excluded.set_by, set_at = excluded.set_at`)
    .run(pipelineId, runnerId, by, nowIso());
}

export function viewOf(r: RunnerRow): RunnerView {
  const owner = db().prepare("SELECT username FROM users WHERE id = ?").get(r.user_id) as { username?: string } | undefined;
  const last = db().prepare("SELECT started_at FROM builds WHERE runner_id = ? AND runner_wait IS NULL ORDER BY started_at DESC LIMIT 1").get(r.id) as { started_at?: string } | undefined;
  const pipelines = (db().prepare("SELECT pipeline_id FROM pipeline_runners WHERE runner_id = ?").all(r.id) as Array<{ pipeline_id: string }>).map((x) => x.pipeline_id);
  const state = runnerState(r.id, r);
  return {
    id: r.id, name: r.name, os: r.os, arch: r.arch, appVersion: r.app_version,
    enabled: !!r.enabled, state: state === "gone" ? "away" : state, busy: busyOn(r.id),
    owner: { id: r.user_id, username: owner?.username ?? null },
    createdAt: r.created_at, lastSeenAt: lastContactIso(r), lastRanAt: last?.started_at ?? null,
    pipelines,
  };
}

// ── The hub: work handed out, output and answers coming back ───────────────

export type OpType = "prepare" | "exec" | "abort" | "commits";
export interface Op { id: string; type: OpType; [k: string]: unknown }
type Line = (stream: "stdout" | "stderr", text: string) => void;

interface Pending {
  op: Op; runnerId: string;
  resolve: (v: any) => void; reject: (e: Error) => void;
  onLine?: Line; createdAt: number; sentAt: number | null; timeoutMs?: number; pickupMs?: number;
}

const queues = new Map<string, Op[]>();
const waiting = new Map<string, (ops: Op[]) => void>();
const pending = new Map<string, Pending>();
const contact = new Map<string, number>();
const seenWritten = new Map<string, number>();
const envNames = new Map<string, string[]>();

export class RunnerLost extends Error {}
/** The computer did not pick the op up (PICKUP_MS): it went away; nothing ran. */
export class NotPickedUp extends Error {}

/** ready: it asks for work; off: its owner turned it off; away: it has not asked lately; gone: removed. */
export function runnerState(id: string, row: RunnerRow | null = getRunner(id)): RunnerState {
  if (!row) return "gone";
  if (!row.enabled) return "off";
  return waiting.has(id) || Date.now() - (contact.get(id) ?? 0) < GRACE_MS ? "ready" : "away";
}

/** Why a run waits for this computer, in words. */
export function whyWaiting(state: RunnerState, name: string): string {
  if (state === "off") return `Run pipelines here is turned off on ${name}`;
  if (state === "gone") return `${name} was removed from the runners`;
  return `${name} is not answering: the EZPipeline app there is closed, asleep or offline`;
}

/** The names of the variables the computer's own environment has (never their values), for a failure's "unset" check. */
export const runnerEnvNames = (id: string) => envNames.get(id) ?? [];

const busyOn = (id: string) => [...pending.values()].filter((p) => p.runnerId === id && p.op.type === "exec").length;
const lastContactIso = (r: RunnerRow) => (contact.has(r.id) ? new Date(contact.get(r.id)!).toISOString() : r.last_seen_at);

function touch(runner: RunnerRow, hello?: Record<string, unknown>) {
  const t = Date.now();
  contact.set(runner.id, t);
  if (t - (seenWritten.get(runner.id) ?? 0) > 30_000) {
    seenWritten.set(runner.id, t);
    db().prepare("UPDATE runners SET last_seen_at = ? WHERE id = ?").run(new Date(t).toISOString(), runner.id);
  }
  if (!hello) return;
  if (typeof hello.enabled === "boolean" && (hello.enabled ? 1 : 0) !== runner.enabled) {
    db().prepare("UPDATE runners SET enabled = ? WHERE id = ?").run(hello.enabled ? 1 : 0, runner.id);
  }
  const os = short(hello.os, 20), arch = short(hello.arch, 20), ver = short(hello.appVersion, 40);
  if ((os && os !== runner.os) || (arch && arch !== runner.arch) || (ver && ver !== runner.app_version)) {
    db().prepare("UPDATE runners SET os = COALESCE(?, os), arch = COALESCE(?, arch), app_version = COALESCE(?, app_version) WHERE id = ?").run(os, arch, ver, runner.id);
  }
  if (Array.isArray(hello.envNames)) envNames.set(runner.id, (hello.envNames as unknown[]).filter((n): n is string => typeof n === "string" && /^[A-Za-z_][A-Za-z0-9_]*$/.test(n)).slice(0, 500));
}

function hand(runnerId: string, op: Op) {
  const w = waiting.get(runnerId);
  if (w) { waiting.delete(runnerId); w([op]); return; }
  const q = queues.get(runnerId) ?? [];
  q.push(op);
  queues.set(runnerId, q);
}

const markSent = (ops: Op[]) => { const t = Date.now(); for (const op of ops) { const p = pending.get(op.id); if (p) p.sentAt = t; } };

/**
 * Give a computer something to do. `done` settles with its answer: for exec, { code, signal }
 * or { error, errno }; for the rest, their result. `onLine` hears exec's output as it comes.
 */
export function send(runnerId: string, op: Omit<Op, "id">, opts: { onLine?: Line; timeoutMs?: number; pickupMs?: number } = {}): { id: string; done: Promise<any> } {
  const id = crypto.randomUUID();
  const full = { ...op, id } as Op;
  const done = new Promise<any>((resolve, reject) => {
    pending.set(id, { op: full, runnerId, resolve, reject, onLine: opts.onLine, createdAt: Date.now(), sentAt: null, timeoutMs: opts.timeoutMs, pickupMs: opts.pickupMs });
  });
  hand(runnerId, full);
  return { id, done };
}

/** Stop a command a computer is running. */
export function abortOp(runnerId: string, opId: string): void {
  send(runnerId, { type: "abort", target: opId }, { timeoutMs: 60_000 }).done.catch(() => { /* it will hear 410 for the command anyway */ });
}

/**
 * A computer asks for work. Answered at once when there is some; otherwise held up to POLL_MS.
 * `running` lists the ops it has: one handed out a while ago that it does not mention was lost
 * on the way, and is handed out again. Returns a function to call if the request goes away.
 */
export function poll(runner: RunnerRow, body: Record<string, unknown>, reply: (ops: Op[]) => void): () => void {
  touch(runner, body);
  const has = new Set(Array.isArray(body.running) ? (body.running as unknown[]).map(String) : []);
  for (const p of pending.values()) {
    if (p.runnerId === runner.id && p.sentAt && Date.now() - p.sentAt > RESEND_MS && !has.has(p.op.id)) {
      p.sentAt = null;
      const q = queues.get(runner.id) ?? [];
      if (!q.some((o) => o.id === p.op.id)) { q.push(p.op); queues.set(runner.id, q); }
    }
  }
  const q = queues.get(runner.id);
  if (q?.length || body.wait === false) {
    queues.delete(runner.id);
    const ops = q ?? [];
    markSent(ops);
    reply(ops);
    return () => {};
  }
  waiting.get(runner.id)?.([]);
  let t: NodeJS.Timeout;
  const fn = (ops: Op[]) => { clearTimeout(t); markSent(ops); reply(ops); };
  t = setTimeout(() => { if (waiting.get(runner.id) === fn) { waiting.delete(runner.id); reply([]); } }, POLL_MS);
  waiting.set(runner.id, fn);
  return () => { clearTimeout(t); if (waiting.get(runner.id) === fn) waiting.delete(runner.id); };
}

/** A command's output. False: no such op here (the run ended, or the server restarted): the computer stops it. */
export function output(runner: RunnerRow, opId: string, lines: unknown): boolean {
  const p = pending.get(opId);
  if (!p || p.runnerId !== runner.id) return false;
  touch(runner);
  if (Array.isArray(lines)) {
    for (const l of lines) {
      if (!Array.isArray(l) || typeof l[1] !== "string") continue;
      p.onLine?.(l[0] === "e" ? "stderr" : "stdout", l[1]);
    }
  }
  return true;
}

/** An op's answer. An exec's answer is its exit, whatever it was; another op's error rejects. */
export function finish(runner: RunnerRow, opId: string, body: Record<string, unknown>): boolean {
  const p = pending.get(opId);
  if (!p || p.runnerId !== runner.id) return false;
  touch(runner);
  pending.delete(opId);
  if (p.op.type !== "exec" && typeof body.error === "string") p.reject(new Error(body.error));
  else p.resolve(body);
  return true;
}

/** Ops whose computer went quiet, or that ran out of time. */
export function sweep(now = Date.now()): void {
  for (const [id, p] of pending) {
    const heard = Math.max(contact.get(p.runnerId) ?? 0, p.createdAt);
    const name = getRunner(p.runnerId)?.name ?? "The computer";
    if (p.pickupMs && p.sentAt === null && now - p.createdAt > p.pickupMs) {
      pending.delete(id);
      const q = queues.get(p.runnerId);
      if (q) queues.set(p.runnerId, q.filter((o) => o.id !== id));
      p.reject(new NotPickedUp(`${name} did not pick it up.`));
    } else if (now - heard > LOST_MS) {
      pending.delete(id);
      // If it comes back still running it, it hears 410 for its output and stops; this says so sooner.
      if (p.op.type === "exec") abortOp(p.runnerId, id);
      p.reject(new RunnerLost(`Lost touch with ${name}: it said nothing for ${Math.round(LOST_MS / 60_000)} minutes (asleep, closed or offline).`));
    } else if (p.timeoutMs && now - p.createdAt > p.timeoutMs) {
      pending.delete(id);
      p.reject(new Error(`${name} did not answer in ${Math.round(p.timeoutMs / 1000)} s.`));
    }
  }
}

let sweeper: NodeJS.Timeout | null = null;
export function startRunners(): void {
  if (sweeper) return;
  sweeper = setInterval(() => sweep(), 10_000);
  sweeper.unref?.();
}

/** For tests: forget everything held in memory. */
export function resetHub(): void {
  queues.clear(); waiting.clear(); pending.clear(); contact.clear(); seenWritten.clear(); envNames.clear();
}

// ── For the engine ─────────────────────────────────────────────────────────

/** "12 s", "4 min". */
export const formatWait = (ms: number) => (ms < 60_000 ? `${Math.max(1, Math.round(ms / 1000))} s` : `${Math.round(ms / 60_000)} min`);

/** Private keys are kept 0600, as the server does for its own copy (ssh refuses a key others can read). */
const isKey = (name: string) => name.endsWith(".pem") || name.endsWith(".key") || name === "id_rsa";

export interface ResourceFile { path: string; data: string; mode: number }

/**
 * A run's resources, for its computer: every file in the layers, outermost first, so a later
 * layer's file of the same name wins there as it does here. Paths are relative and use "/";
 * links are not followed. Throws when they weigh more than a run should carry.
 */
export function collectResourceFiles(layers: string[]): ResourceFile[] {
  const byPath = new Map<string, ResourceFile>();
  let total = 0;
  const walk = (root: string, dir: string) => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, e.name);
      if (e.isDirectory()) { walk(root, full); continue; }
      if (!e.isFile()) continue;
      const rel = path.relative(root, full).split(path.sep).join("/");
      const size = fs.statSync(full).size;
      if (size > FILE_MAX) throw new Error(`The resource ${rel} is ${Math.round(size / 1024 ** 2)} MB: a run sends its computer files up to ${FILE_MAX / 1024 ** 2} MB.`);
      const was = byPath.get(rel);
      total += size - (was ? Buffer.byteLength(was.data, "base64") : 0);
      if (total > FILES_MAX) throw new Error(`The resources weigh more than ${FILES_MAX / 1024 ** 2} MB, more than a run sends its computer.`);
      byPath.set(rel, { path: rel, data: fs.readFileSync(full).toString("base64"), mode: isKey(e.name) ? 0o600 : (fs.statSync(full).mode & 0o777) || 0o644 });
    }
  };
  for (const d of layers) walk(d, d);
  return [...byPath.values()];
}
