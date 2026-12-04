/**
 * What is using the data volume, and freeing it (Phase 14, f173).
 *
 * 2.0.3's System health added up each top-level folder of the data directory,
 * so "pipelines" was 7.9 GB on a real instance and said nothing useful: almost
 * all of it was workspaces (each pipeline's checkout and build output, kept
 * between runs), with run history beside them. This splits the volume by what
 * a person can decide about:
 *
 *  - Workspaces: per pipeline. A run wipes its workspace when it starts afresh
 *    anyway, so clearing one only costs "re-run from a step" of its last run.
 *  - Run history: each run's files (build-history/<id>) and its log lines,
 *    which live in the database. Old runs can go, never one that is running
 *    or waiting, always keeping each pipeline's newest few.
 *  - Database, backups (app.db.before-*, config-backup-*), plugins, git cache,
 *    exports, server logs, and the pipelines' own configuration.
 *
 * Sizes come from `du -sk` where there is one (what the disk really holds,
 * fast on big trees), else a walk. Measuring is cached for five minutes.
 *
 * Every function takes its paths and database, so the tests drive it on a
 * temporary directory.
 */
import fs from "fs";
import path from "path";
import { execFile } from "child_process";
import { promisify } from "util";
import type { Database } from "better-sqlite3";

const execFileAsync = promisify(execFile);

export interface StorageContext {
  dataDir: string;
  logsDir: string;
  dbPath: string;
  db: Database;
  /** The loaded pipelines: where their YAML is tells where their folder is. */
  pipelines: { id: string; appName?: string; group?: string; filePath?: string }[];
}

export type CategoryId = "workspaces" | "history" | "database" | "backups" | "plugins" | "gitCache" | "exports" | "logs" | "config" | "other";

export interface Workspace {
  /** Its pipeline, or null for a folder no loaded pipeline owns. */
  pipelineId: string | null;
  name: string;
  group: string;
  /** Relative to the data directory. */
  rel: string;
  bytes: number;
  /** A run is going or waiting in it: it cannot be cleared now. */
  busy: boolean;
  lastRunAt: string | null;
}

export interface Backup { name: string; bytes: number; at: string | null }

export interface StorageReport {
  measuredAt: string;
  disk: { total: number; free: number } | null;
  total: number;
  categories: { id: CategoryId; bytes: number }[];
  workspaces: Workspace[];
  history: {
    runs: number;
    oldest: string | null;
    /** build-history folders. */
    fileBytes: number;
    /** Log lines in the database, estimated from their length. */
    logBytes: number;
    logLines: number;
    /** Folders whose run is no longer in the database (counted in fileBytes). */
    orphans: number;
    orphanBytes: number;
    perPipeline: { pipelineId: string; name: string; runs: number; bytes: number }[];
  };
  database: { bytes: number; walBytes: number; reclaimable: number };
  backups: Backup[];
  busy: number;
}

const BUSY = "('running','paused','pending','queued')";
const BACKUP_RE = /^(app\.db\.(before|bak|backup)[\w.-]*|config-backup-[\w.-]+|[\w.-]+\.bak)$/;

/* ── Measuring ─────────────────────────────────────────────────────────── */

async function walk(dir: string, budget = { files: 2_000_000 }): Promise<number> {
  let total = 0;
  let entries: fs.Dirent[];
  try { entries = await fs.promises.readdir(dir, { withFileTypes: true }); } catch { return 0; }
  for (const e of entries) {
    if (budget.files-- <= 0) break;
    const p = path.join(dir, e.name);
    if (e.isDirectory()) total += await walk(p, budget);
    else if (e.isFile()) { try { total += (await fs.promises.lstat(p)).size; } catch { /* vanished */ } }
  }
  return total;
}

let duWorks: boolean | null = process.platform === "win32" ? false : null;

/** What a folder or file takes on disk. */
export async function sizeOf(p: string): Promise<number> {
  let st: fs.Stats;
  try { st = await fs.promises.lstat(p); } catch { return 0; }
  if (!st.isDirectory()) return st.size;
  if (duWorks !== false) {
    try {
      const { stdout } = await execFileAsync("du", ["-sk", p], { timeout: 120_000, maxBuffer: 1 << 20 });
      const kb = Number(stdout.trim().split(/\s+/)[0]);
      if (Number.isFinite(kb)) { duWorks = true; return kb * 1024; }
    } catch (e: any) {
      // du prints what it could not read and still sums the rest.
      const kb = Number(String(e?.stdout ?? "").trim().split(/\s+/)[0]);
      if (Number.isFinite(kb) && kb > 0) return kb * 1024;
      if (duWorks === null) duWorks = false;
    }
  }
  return walk(p);
}

async function pool<T, R>(items: T[], n: number, fn: (t: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let i = 0;
  await Promise.all(Array.from({ length: Math.min(n, items.length) }, async () => {
    while (i < items.length) { const k = i++; out[k] = await fn(items[k]); }
  }));
  return out;
}

const exists = (p: string) => { try { fs.accessSync(p); return true; } catch { return false; } };

interface PipelineDir { dir: string; pipelineId: string | null; name: string; group: string }

/** Every pipeline's own folder: its bundle folder (.pipeline), and the legacy workspace folders. */
export function pipelineDirs(ctx: StorageContext): PipelineDir[] {
  const root = path.join(ctx.dataDir, "pipelines");
  const byDir = new Map<string, StorageContext["pipelines"][number]>();
  for (const p of ctx.pipelines) if (p.filePath) byDir.set(path.resolve(path.dirname(p.filePath)), p);
  const out: PipelineDir[] = [];
  const visit = (dir: string, depth: number) => {
    if (depth > 12) return;
    let items: fs.Dirent[];
    try { items = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
    if (items.some((i) => i.name === ".pipeline")) {
      const p = byDir.get(path.resolve(dir));
      const rel = path.relative(root, dir).split(path.sep);
      out.push({ dir, pipelineId: p?.id ?? null, name: p?.appName ?? rel[rel.length - 1], group: p?.group ?? rel.slice(0, -1).join("/") });
      return;
    }
    for (const i of items) {
      if (!i.isDirectory() || i.name === "_legacy_workspaces" || i.name === "workspace" || i.name === "build-history" || i.name === "node_modules") continue;
      visit(path.join(dir, i.name), depth + 1);
    }
  };
  visit(root, 0);
  const legacy = path.join(root, "_legacy_workspaces");
  try {
    for (const d of fs.readdirSync(legacy, { withFileTypes: true })) {
      if (!d.isDirectory()) continue;
      const p = ctx.pipelines.find((x) => x.id === d.name);
      out.push({ dir: path.join(legacy, d.name), pipelineId: p?.id ?? null, name: p?.appName ?? d.name, group: p?.group ?? "" });
    }
  } catch { /* none */ }
  return out;
}

const historyDirsOf = (dir: string) => ["build-history", "builds"].map((n) => path.join(dir, n)).filter(exists);

let cache: { at: number; key: string; value: StorageReport } | null = null;

export async function storageReport(ctx: StorageContext, opts: { fresh?: boolean } = {}): Promise<StorageReport> {
  const key = ctx.dataDir;
  if (!opts.fresh && cache && cache.key === key && Date.now() - cache.at < 5 * 60_000) {
    // Busy flags change by the second; the sizes do not.
    const busy = busyTargets(ctx);
    return { ...cache.value, workspaces: cache.value.workspaces.map((w) => ({ ...w, busy: !!w.pipelineId && busy.has(w.pipelineId) })), busy: busy.size };
  }
  const db = ctx.db;
  const busy = busyTargets(ctx);
  const dirs = pipelineDirs(ctx);
  const lastRun = new Map((db.prepare(`SELECT target, MAX(started_at) AS at FROM builds GROUP BY target`).all() as { target: string; at: string | null }[]).map((r) => [r.target, r.at]));

  // Workspaces, and each pipeline's run files.
  const measured = await pool(dirs, 4, async (d) => {
    const ws = path.join(d.dir, "workspace");
    const hist = historyDirsOf(d.dir);
    return {
      d,
      ws: exists(ws) ? await sizeOf(ws) : null,
      hist: (await Promise.all(hist.map(sizeOf))).reduce((a, b) => a + b, 0),
    };
  });
  const workspaces: Workspace[] = measured.filter((m) => m.ws !== null).map((m) => ({
    pipelineId: m.d.pipelineId, name: m.d.name, group: m.d.group, rel: path.relative(ctx.dataDir, path.join(m.d.dir, "workspace")),
    bytes: m.ws!, busy: !!m.d.pipelineId && busy.has(m.d.pipelineId), lastRunAt: m.d.pipelineId ? lastRun.get(m.d.pipelineId) ?? null : null,
  })).sort((a, b) => b.bytes - a.bytes);
  const wsBytes = workspaces.reduce((a, w) => a + w.bytes, 0);
  const histFileBytes = measured.reduce((a, m) => a + m.hist, 0);

  // Run history in the database.
  const runs = db.prepare(`SELECT COUNT(*) AS n, MIN(started_at) AS oldest FROM builds`).get() as { n: number; oldest: string | null };
  const logs = db.prepare(`SELECT COUNT(*) AS n, COALESCE(SUM(LENGTH(message)), 0) AS bytes FROM build_logs`).get() as { n: number; bytes: number };
  // A row costs more than its text: rowid, build id, timestamp, the index on (build_id, id).
  const logBytes = logs.bytes + logs.n * 64;
  const perRuns = new Map((db.prepare(`SELECT target, COUNT(*) AS n FROM builds GROUP BY target`).all() as { target: string; n: number }[]).map((r) => [r.target, r.n]));
  const perPipeline = measured.filter((m) => m.d.pipelineId).map((m) => ({ pipelineId: m.d.pipelineId!, name: m.d.name, runs: perRuns.get(m.d.pipelineId!) ?? 0, bytes: m.hist }))
    .filter((p) => p.runs > 0 || p.bytes > 0).sort((a, b) => b.bytes - a.bytes);
  const orphans = orphanRunDirs(ctx, dirs);
  const orphanBytes = (await pool(orphans, 4, sizeOf)).reduce((a, b) => a + b, 0);

  // The database file, and what VACUUM would give back.
  const dbBytes = fileSize(ctx.dbPath);
  const walBytes = fileSize(`${ctx.dbPath}-wal`);
  let reclaimable = 0;
  try {
    const free = (db.pragma("freelist_count", { simple: true }) as number) ?? 0;
    const page = (db.pragma("page_size", { simple: true }) as number) ?? 4096;
    reclaimable = free * page;
  } catch { /* fine */ }

  // The rest of the data directory, by what it is.
  const top = (() => { try { return fs.readdirSync(ctx.dataDir, { withFileTypes: true }); } catch { return []; } })();
  const backups: Backup[] = [];
  const bytes: Record<CategoryId, number> = { workspaces: wsBytes, history: histFileBytes + logBytes, database: Math.max(0, dbBytes + walBytes - logBytes), backups: 0, plugins: 0, gitCache: 0, exports: 0, logs: 0, config: 0, other: 0 };
  const logsInside = path.resolve(ctx.logsDir).startsWith(path.resolve(ctx.dataDir) + path.sep);
  await pool(top, 4, async (e) => {
    const p = path.join(ctx.dataDir, e.name);
    if (e.name === "app.db" || e.name === "app.db-wal" || e.name === "app.db-shm") return;
    if (BACKUP_RE.test(e.name)) {
      const b = await sizeOf(p);
      let at: string | null = null;
      try { at = fs.statSync(p).mtime.toISOString(); } catch { /* gone */ }
      backups.push({ name: e.name, bytes: b, at });
      bytes.backups += b;
      return;
    }
    if (e.name === "pipelines") {
      const all = await sizeOf(p);
      bytes.config += Math.max(0, all - wsBytes - histFileBytes);
      return;
    }
    if (logsInside && path.resolve(p) === path.resolve(ctx.logsDir)) return;
    const b = await sizeOf(p);
    const cat: CategoryId = e.name === "plugins" ? "plugins" : e.name === "git-cache" ? "gitCache" : e.name === "exports" ? "exports" : e.name === "logs" ? "logs" : "other";
    bytes[cat] += b;
  });
  bytes.logs += await sizeOf(ctx.logsDir);

  let disk: StorageReport["disk"] = null;
  try { const s = await fs.promises.statfs(ctx.dataDir); disk = { total: s.blocks * s.bsize, free: s.bavail * s.bsize }; } catch { /* unsupported */ }

  const categories = (Object.entries(bytes) as [CategoryId, number][]).map(([id, b]) => ({ id, bytes: b })).sort((a, b) => b.bytes - a.bytes);
  const value: StorageReport = {
    measuredAt: new Date().toISOString(),
    disk,
    total: categories.reduce((a, c) => a + c.bytes, 0),
    categories,
    workspaces,
    history: { runs: runs.n, oldest: runs.oldest, fileBytes: histFileBytes, logBytes, logLines: logs.n, orphans: orphans.length, orphanBytes, perPipeline },
    database: { bytes: dbBytes, walBytes, reclaimable },
    backups: backups.sort((a, b) => b.bytes - a.bytes),
    busy: busy.size,
  };
  cache = { at: Date.now(), key, value };
  return value;
}

export function forgetMeasurements() { cache = null; }

function fileSize(p: string) { try { return fs.statSync(p).size; } catch { return 0; } }

function busyTargets(ctx: StorageContext): Set<string> {
  return new Set((ctx.db.prepare(`SELECT DISTINCT target FROM builds WHERE status IN ${BUSY}`).all() as { target: string }[]).map((r) => r.target));
}

/** Run folders whose run is no longer in the database (deleted by hand, or by 2.0's clear history). */
function orphanRunDirs(ctx: StorageContext, dirs = pipelineDirs(ctx)): string[] {
  const has = ctx.db.prepare(`SELECT 1 FROM builds WHERE id = ?`);
  const out: string[] = [];
  for (const d of dirs) {
    for (const h of historyDirsOf(d.dir)) {
      let ids: string[] = [];
      try { ids = fs.readdirSync(h); } catch { continue; }
      for (const id of ids) if (!has.get(id)) out.push(path.join(h, id));
    }
  }
  return out;
}

/* ── Freeing space ─────────────────────────────────────────────────────── */

export interface CleanResult { freed: number; removed: number; skipped: string[]; note?: string }

function rm(p: string) { fs.rmSync(p, { recursive: true, force: true, maxRetries: 2 }); }

/**
 * Clears workspaces: one (by pipeline id, or by its path for a folder no
 * pipeline owns) or every idle one. A workspace with a run going or waiting
 * is never touched: a gate resumes into it.
 */
export async function clearWorkspaces(ctx: StorageContext, which: { pipelineId?: string; rel?: string; all?: boolean }): Promise<CleanResult> {
  const busy = busyTargets(ctx);
  const res: CleanResult = { freed: 0, removed: 0, skipped: [] };
  const targets = pipelineDirs(ctx).filter((d) => which.all || (which.pipelineId && d.pipelineId === which.pipelineId)
    || (which.rel && path.relative(ctx.dataDir, path.join(d.dir, "workspace")) === which.rel));
  if (!which.all && targets.length === 0) throw Object.assign(new Error("There is no such workspace."), { status: 404 });
  for (const d of targets) {
    const ws = path.join(d.dir, "workspace");
    if (!exists(ws)) continue;
    if (d.pipelineId && busy.has(d.pipelineId)) { res.skipped.push(`${d.name}: a run is going or waiting in it`); continue; }
    res.freed += await sizeOf(ws);
    rm(ws);
    res.removed += 1;
  }
  forgetMeasurements();
  return res;
}

export interface RunsPlan { ids: string[]; dirs: string[]; bytes: number; logLines: number; keptWithImages: number }

/**
 * Which runs "older than N days, keeping each pipeline's newest K" means.
 * Never a run that is going or waiting; by default never one that recorded an
 * image either, since a rollback goes back to one of those.
 */
export async function planRuns(ctx: StorageContext, o: { olderThanDays: number; keep: number; keepImages?: boolean }): Promise<RunsPlan> {
  const days = Math.max(0, Math.floor(Number(o.olderThanDays)));
  const keep = Math.max(0, Math.floor(Number(o.keep)));
  const cutoff = new Date(Date.now() - days * 86400e3).toISOString();
  const db = ctx.db;
  const hasArtifacts = !!db.prepare(`SELECT 1 FROM sqlite_master WHERE type='table' AND name='build_artifacts'`).get();
  const rows = db.prepare(`
    SELECT id, target, started_at AS at, status,
           ROW_NUMBER() OVER (PARTITION BY target ORDER BY started_at DESC, build_number DESC) AS n
      FROM builds`).all() as { id: string; target: string; at: string | null; status: string; n: number }[];
  const withImages = hasArtifacts && o.keepImages !== false
    ? new Set((db.prepare(`SELECT DISTINCT build_id FROM build_artifacts`).all() as { build_id: string }[]).map((r) => r.build_id))
    : new Set<string>();
  let keptWithImages = 0;
  const ids: string[] = [];
  for (const r of rows) {
    if (["running", "paused", "pending", "queued"].includes(r.status)) continue;
    if (r.n <= keep) continue;
    if (r.at && r.at >= cutoff) continue;
    if (withImages.has(r.id)) { keptWithImages += 1; continue; }
    ids.push(r.id);
  }
  const want = new Set(ids);
  const dirs: string[] = [];
  for (const d of pipelineDirs(ctx)) for (const h of historyDirsOf(d.dir)) {
    let names: string[] = [];
    try { names = fs.readdirSync(h); } catch { continue; }
    for (const n of names) if (want.has(n)) dirs.push(path.join(h, n));
  }
  const bytes = (await pool(dirs, 4, sizeOf)).reduce((a, b) => a + b, 0);
  let logLines = 0;
  let logBytes = 0;
  const count = db.prepare(`SELECT COUNT(*) AS n, COALESCE(SUM(LENGTH(message)), 0) AS b FROM build_logs WHERE build_id = ?`);
  for (const id of ids) { const c = count.get(id) as { n: number; b: number }; logLines += c.n; logBytes += c.b + c.n * 64; }
  return { ids, dirs, bytes: bytes + logBytes, logLines, keptWithImages };
}

/** Deletes those runs: their rows, log lines, substeps and folders. Then compacts the database if nothing is running. */
export async function deleteRuns(ctx: StorageContext, o: { olderThanDays: number; keep: number; keepImages?: boolean }): Promise<CleanResult> {
  const plan = await planRuns(ctx, o);
  const db = ctx.db;
  const before = fileSize(ctx.dbPath) + fileSize(`${ctx.dbPath}-wal`);
  let filesFreed = 0;
  for (const d of plan.dirs) { filesFreed += await sizeOf(d); rm(d); }
  const tables = (db.prepare(`SELECT name FROM sqlite_master WHERE type='table'`).all() as { name: string }[]).map((t) => t.name);
  const del = db.transaction((ids: string[]) => {
    for (let i = 0; i < ids.length; i += 400) {
      const chunk = ids.slice(i, i + 400);
      const q = chunk.map(() => "?").join(",");
      for (const t of ["build_logs", "build_substeps", "build_artifacts"]) if (tables.includes(t)) db.prepare(`DELETE FROM ${t} WHERE build_id IN (${q})`).run(...chunk);
      // By id, and only finished ones: a run that started meanwhile is not in the plan.
      db.prepare(`DELETE FROM builds WHERE id IN (${q}) AND status NOT IN ${BUSY}`).run(...chunk);
    }
  });
  del(plan.ids);
  const note = compact(ctx);
  const after = fileSize(ctx.dbPath) + fileSize(`${ctx.dbPath}-wal`);
  forgetMeasurements();
  return { freed: filesFreed + Math.max(0, before - after), removed: plan.ids.length, skipped: plan.keptWithImages ? [`${plan.keptWithImages} run${plan.keptWithImages === 1 ? "" : "s"} that pushed an image (kept for rollback)`] : [], note };
}

/**
 * VACUUM gives the database's free pages back to the disk. It holds the
 * database for a few seconds on a big file, so not while anything runs:
 * then the space is reused by new runs instead, and it says so.
 */
export function compact(ctx: StorageContext): string | undefined {
  if (busyTargets(ctx).size > 0) return "A run is going, so the database was not compacted: its free space is reused by new runs. Compact it later from here.";
  try {
    ctx.db.exec("VACUUM");
    try { ctx.db.pragma("wal_checkpoint(TRUNCATE)"); } catch { /* not WAL */ }
  } catch (e: any) {
    return `The database could not be compacted: ${e.message}`;
  }
  return undefined;
}

export async function compactDatabase(ctx: StorageContext): Promise<CleanResult> {
  const before = fileSize(ctx.dbPath) + fileSize(`${ctx.dbPath}-wal`);
  const note = compact(ctx);
  if (note) throw Object.assign(new Error(note), { status: 409 });
  forgetMeasurements();
  return { freed: Math.max(0, before - fileSize(ctx.dbPath) - fileSize(`${ctx.dbPath}-wal`)), removed: 0, skipped: [] };
}

export async function deleteOrphans(ctx: StorageContext): Promise<CleanResult> {
  const res: CleanResult = { freed: 0, removed: 0, skipped: [] };
  for (const d of orphanRunDirs(ctx)) { res.freed += await sizeOf(d); rm(d); res.removed += 1; }
  forgetMeasurements();
  return res;
}

/** One backup, by its name in the data directory: only names that are backups. */
export async function deleteBackup(ctx: StorageContext, name: string): Promise<CleanResult> {
  if (!BACKUP_RE.test(name) || name.includes("/") || name.includes("\\") || name.startsWith(".")) throw Object.assign(new Error("That is not a backup."), { status: 400 });
  const p = path.join(ctx.dataDir, name);
  if (!exists(p)) throw Object.assign(new Error("There is no such backup."), { status: 404 });
  const freed = await sizeOf(p);
  rm(p);
  forgetMeasurements();
  return { freed, removed: 1, skipped: [] };
}

/** Exports, the git cache, or old server logs: caches that rebuild themselves. */
export async function clearFolder(ctx: StorageContext, which: "exports" | "gitCache" | "logs"): Promise<CleanResult> {
  const res: CleanResult = { freed: 0, removed: 0, skipped: [] };
  if (which === "gitCache" && busyTargets(ctx).size > 0) throw Object.assign(new Error("A run is going and may be reading the git cache. Clear it when nothing runs."), { status: 409 });
  const dir = which === "logs" ? ctx.logsDir : path.join(ctx.dataDir, which === "gitCache" ? "git-cache" : "exports");
  let names: string[] = [];
  try { names = fs.readdirSync(dir); } catch { return res; }
  // Server logs: everything but the newest file of each name, which is being written.
  const weekAgo = Date.now() - 7 * 86400e3;
  for (const n of names) {
    const p = path.join(dir, n);
    if (which === "logs") {
      let st: fs.Stats;
      try { st = fs.statSync(p); } catch { continue; }
      if (!st.isFile() || st.mtimeMs > weekAgo) { continue; }
    }
    res.freed += await sizeOf(p);
    rm(p);
    res.removed += 1;
  }
  forgetMeasurements();
  return res;
}
