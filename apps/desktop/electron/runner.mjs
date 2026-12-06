// Run pipelines on this computer for a server (2.4.0, design f201): Settings › Where it runs ›
// Run pipelines on this Mac. The server keeps the run (its steps, gates, log and record); this
// runs what has to happen where the files are, natively, as the person signed in here, with
// the environment their login shell has (PATH with Homebrew and nvm, their keys and sign-ins).
//
// It calls out and nothing calls in (the server's services/runners.ts):
//   POST /api/runner/poll              what to do: held open up to 25 s
//   POST /api/runner/ops/:id/output    a command's lines, in batches
//   POST /api/runner/ops/:id/done      its answer
//
//   prepare   the pipeline's folder here, runs/<pipeline id>/workspace: emptied unless the
//             run carries on, its resources written into workspace/resources
//   exec      a command in a shell, in its own process group, with the run's variables over
//             this computer's own
//   abort     stop that group: SIGTERM, then SIGKILL after 5 s
//   commits   the commits in the folder's repository, for the run's record
//
// Only what an admin of that server set to run on this computer is sent here, and only while
// its owner has it on. Its secret proves which computer this is and nothing more.

import { execFile, spawn } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { arch as osArch, hostname } from "node:os";
import { dirname, join, resolve, sep } from "node:path";

const POLL_TIMEOUT_MS = 40_000;
const FLUSH_MS = 250, FLUSH_LINES = 200, LINE_MAX = 64 * 1024;
const KILL_GRACE_MS = 5000;
const ENV_TTL_MS = 5 * 60_000;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** A folder name for a pipeline id. */
export const folderFor = (id) => String(id ?? "").replace(/[^A-Za-z0-9._-]/g, "_").slice(0, 100) || "pipeline";

/** The address a runner may talk to: https, or http to this computer only (what it is sent runs here). */
export function allowedBase(url) {
  try {
    const u = new URL(url);
    if (u.protocol === "https:") return true;
    return u.protocol === "http:" && ["127.0.0.1", "localhost", "[::1]"].includes(u.hostname);
  } catch { return false; }
}

/** Variables the app has that a step should not: Electron's own, and Node's settings for it. */
const APP_ONLY = /^(ELECTRON_|NODE_OPTIONS$|NODE_ENV$|EZP_|CHROME_|GOOGLE_API_KEY$)/;

/**
 * The environment a login shell here has, which is what a person's Terminal has: Homebrew and
 * nvm on the PATH, the variables their profile sets. An app opened from the Dock has neither.
 */
export function loginEnv({ shell = process.env.SHELL || (process.platform === "darwin" ? "/bin/zsh" : "/bin/bash"), base = process.env } = {}) {
  const clean = Object.fromEntries(Object.entries(base).filter(([k, v]) => typeof v === "string" && !APP_ONLY.test(k)));
  if (process.platform === "win32") return Promise.resolve(clean);
  return new Promise((done) => {
    execFile(shell, ["-ilc", "/usr/bin/env -0"], { timeout: 10_000, maxBuffer: 8 * 1024 ** 2, env: { ...clean, TERM: "dumb" }, encoding: "utf8" }, (err, out) => {
      const env = {};
      for (const pair of String(out ?? "").split("\0")) {
        const i = pair.indexOf("=");
        if (i > 0) env[pair.slice(0, i)] = pair.slice(i + 1);
      }
      if (err || !env.PATH) {
        done({ ...clean, PATH: [clean.PATH, "/opt/homebrew/bin", "/usr/local/bin"].filter(Boolean).join(":") });
        return;
      }
      for (const k of Object.keys(env)) if (APP_ONLY.test(k) || ["PWD", "OLDPWD", "SHLVL", "_"].includes(k)) delete env[k];
      done(env);
    });
  });
}

/** The repository a run worked in: the folder, or one level down (ProvenanceService.findRepo). */
function findRepo(dir) {
  if (!dir || !existsSync(dir)) return null;
  if (existsSync(join(dir, ".git"))) return dir;
  try {
    for (const e of readdirSync(dir, { withFileTypes: true })) {
      if (e.isDirectory() && e.name !== "node_modules" && existsSync(join(dir, e.name, ".git"))) return join(dir, e.name);
    }
  } catch { /* unreadable */ }
  return null;
}

const git = (repo, args, env) => new Promise((ok, no) => {
  execFile("git", args, { cwd: repo, env, encoding: "utf8", timeout: 15_000, maxBuffer: 8 * 1024 ** 2 }, (err, out) => (err ? no(err) : ok(String(out).trim())));
});

/** The commits for the run's record: the range since the last good run, else the head alone. */
export async function commits({ workspace, previous, format }, env = process.env) {
  const repo = findRepo(workspace);
  if (!repo || typeof format !== "string") return { headSha: null, raw: "" };
  let head;
  try { head = await git(repo, ["rev-parse", "HEAD"], env); } catch { return { headSha: null, raw: "" }; }
  let raw = "";
  if (typeof previous === "string" && /^[0-9a-f]{7,64}$/.test(previous) && previous !== head) {
    try {
      await git(repo, ["cat-file", "-e", `${previous}^{commit}`], env);
      raw = await git(repo, ["log", `--format=${format}`, "--max-count=50", `${previous}..${head}`], env);
    } catch { raw = ""; }
  }
  if (!raw) { try { raw = await git(repo, ["log", `--format=${format}`, "--max-count=1", head], env); } catch { raw = ""; } }
  return { headSha: head, raw };
}

/** The run's folder here, with its resources written in. */
export function prepare(runsDir, { pipeline, clean, files }) {
  const dir = join(runsDir, folderFor(pipeline?.id));
  const ws = join(dir, "workspace");
  if (clean) rmSync(ws, { recursive: true, force: true });
  const res = join(ws, "resources");
  mkdirSync(res, { recursive: true });
  for (const f of Array.isArray(files) ? files : []) {
    const target = resolve(res, String(f.path ?? ""));
    if (!target.startsWith(res + sep)) throw new Error(`a resource's path leaves its folder: ${f.path}`);
    mkdirSync(dirname(target), { recursive: true });
    const mode = Number(f.mode) & 0o777 || 0o644;
    writeFileSync(target, Buffer.from(String(f.data ?? ""), "base64"), { mode });
    chmodSync(target, mode);
  }
  // For a person looking in the folder: which pipeline this is.
  try { writeFileSync(join(dir, "pipeline.txt"), `${pipeline?.name ?? ""}\n`); } catch { /* not needed */ }
  return { workspace: ws };
}

/** Stop a process group: ask, then insist. */
function killGroup(child) {
  if (!child?.pid || child.exitCode !== null || child.signalCode) return;
  const sig = (s) => { try { if (process.platform === "win32") child.kill(s); else process.kill(-child.pid, s); } catch { /* gone */ } };
  sig("SIGTERM");
  const t = setTimeout(() => { if (child.exitCode === null && !child.signalCode) sig("SIGKILL"); }, KILL_GRACE_MS);
  t.unref?.();
}

/**
 * One server this computer runs pipelines for.
 *
 * @param o.base       () => the server's address (this computer's own server can move ports)
 * @param o.secret     its runner secret (ezr_…)
 * @param o.runsDir    where pipelines' folders go
 * @param o.fetch      fetch, or Electron's net.fetch for a server elsewhere
 * @param o.hello      { os, arch, appVersion } said with each poll
 * @param o.onBusy     (count) => void: commands running, to keep the computer awake
 * @param o.onChange   () => void: connected, an error, a run started or ended
 */
export function createLoop({ base, secret, runsDir, fetch: f = fetch, hello = {}, env: envOf = loginEnv, log = () => {}, onBusy = () => {}, onChange = () => {} }) {
  const jobs = new Map();      // op id → { child?, lines, timer, sending, gone }
  let stopped = false, ctrl = null;
  const st = { connected: false, error: null, lastRanAt: null, pipeline: null, since: null };
  let env = null, envAt = 0;
  const environment = async () => {
    if (!env || Date.now() - envAt > ENV_TTL_MS) { env = await envOf(); envAt = Date.now(); }
    return env;
  };
  const headers = { authorization: `Bearer ${secret}`, "content-type": "application/json" };
  const url = (p) => `${String(base()).replace(/\/+$/, "")}/api/runner${p}`;
  const post = (p, body, ms = 30_000) => f(url(p), { method: "POST", headers, body: JSON.stringify(body), signal: AbortSignal.timeout(ms) });
  const busy = () => [...jobs.values()].filter((j) => j.exec).length;

  /** An answer, sent until it lands (or nobody wants it any more): turned off, a run that was going still finishes. */
  async function answer(id, body) {
    for (let i = 0; i < 12; i++) {
      try {
        const r = await post(`/ops/${encodeURIComponent(id)}/done`, body);
        if (r.ok || r.status === 410 || r.status === 401) return;
      } catch { /* the server is restarting, or asleep */ }
      await sleep(Math.min(1000 * 2 ** i, 15_000));
    }
  }

  async function run(op, fn) {
    jobs.set(op.id, { lines: [] });
    try {
      const result = await fn();
      await answer(op.id, result ?? {});
    } catch (e) {
      await answer(op.id, { error: e?.message ?? String(e) });
    } finally {
      jobs.delete(op.id);
    }
  }

  function exec(op) {
    const job = { exec: true, lines: [], timer: null, sending: Promise.resolve(), gone: false, child: null, ended: false };
    jobs.set(op.id, job);
    onBusy(busy());
    st.since = st.since ?? new Date().toISOString();
    onChange();

    const send = () => {
      clearTimeout(job.timer);
      job.timer = null;
      if (!job.lines.length) return job.sending;
      const lines = job.lines.splice(0);
      job.sending = job.sending.then(async () => {
        if (job.gone) return;
        for (let i = 0; i < 5; i++) {
          try {
            const r = await post(`/ops/${encodeURIComponent(op.id)}/output`, { lines });
            if (r.status === 410) { job.gone = true; log(`runner: the server no longer wants ${op.id}: stopping it`); killGroup(job.child); }
            return;
          } catch { await sleep(1000 * (i + 1)); }
        }
      });
      return job.sending;
    };
    const push = (stream, text) => {
      job.lines.push([stream, text.length > LINE_MAX ? `${text.slice(0, LINE_MAX)} …` : text]);
      if (job.lines.length >= FLUSH_LINES) void send();
      else if (!job.timer) job.timer = setTimeout(() => void send(), FLUSH_MS);
    };
    const splitter = (stream) => {
      let buf = "";
      return {
        data: (d) => {
          buf += d;
          let i;
          while ((i = buf.indexOf("\n")) >= 0) { push(stream, buf.slice(0, i).replace(/\r$/, "")); buf = buf.slice(i + 1); }
          if (buf.length > LINE_MAX) { push(stream, buf); buf = ""; }
        },
        end: () => { if (buf) push(stream, buf.replace(/\r$/, "")); buf = ""; },
      };
    };
    const finish = async (result) => {
      if (job.ended) return;
      job.ended = true;
      await send();
      await job.sending;
      await answer(op.id, result);
      jobs.delete(op.id);
      st.lastRanAt = new Date().toISOString();
      if (!busy()) st.since = null;
      onBusy(busy());
      onChange();
    };

    void (async () => {
      try {
        const own = await environment();
        const vars = Object.fromEntries(Object.entries(op.env ?? {}).filter(([, v]) => v !== null && v !== undefined).map(([k, v]) => [k, String(v)]));
        const cwd = String(op.cwd ?? runsDir);
        try { mkdirSync(cwd, { recursive: true }); } catch { /* spawn says why */ }
        const shell = typeof op.shell === "string" && op.shell.startsWith("/") ? op.shell : true;
        const child = spawn(String(op.command ?? ""), [], { cwd, env: { ...own, ...vars }, shell, detached: process.platform !== "win32", windowsHide: true });
        job.child = child;
        const out = splitter("o"), err = splitter("e");
        child.stdout.setEncoding("utf8");
        child.stderr.setEncoding("utf8");
        child.stdout.on("data", out.data);
        child.stderr.on("data", err.data);
        child.on("error", (e) => { out.end(); err.end(); void finish({ error: e.message, errno: e.code ?? null }); });
        child.on("close", (code, signal) => { out.end(); err.end(); void finish({ code, signal }); });
        if (job.gone) killGroup(child);
      } catch (e) {
        void finish({ error: e?.message ?? String(e), errno: e?.code ?? null });
      }
    })();
  }

  function handle(op) {
    if (!op || typeof op.id !== "string" || jobs.has(op.id)) return;
    if (op.type === "exec") return exec(op);
    if (op.type === "abort") {
      const job = jobs.get(String(op.target));
      if (job) { job.gone = true; killGroup(job.child); }
      return void run(op, async () => ({ stopped: !!job }));
    }
    if (op.type === "prepare") {
      return void run(op, async () => {
        st.pipeline = op.pipeline?.name ?? null;
        env = null;   // read again for each run: a profile changed since is in effect
        onChange();
        return prepare(runsDir, op);
      });
    }
    if (op.type === "commits") return void run(op, async () => commits(op, await environment()));
    return void run(op, async () => { throw new Error(`this EZPipeline app does not know "${op.type}": update it`); });
  }

  async function loop() {
    let backoff = 1000;
    while (!stopped) {
      try {
        ctrl = new AbortController();
        const r = await f(url("/poll"), {
          method: "POST", headers,
          body: JSON.stringify({ enabled: true, ...hello, envNames: Object.keys(await environment()), running: [...jobs.keys()] }),
          signal: AbortSignal.any([ctrl.signal, AbortSignal.timeout(POLL_TIMEOUT_MS)]),
        });
        if (r.status === 401) {
          st.connected = false;
          st.error = "This server no longer knows this computer. Turn Run pipelines here off and on again.";
          stopped = true;
          onChange();
          break;
        }
        if (!r.ok) throw new Error(`the server answered ${r.status}`);
        const { ops } = await r.json();
        if (!st.connected || st.error) { st.connected = true; st.error = null; onChange(); }
        backoff = 1000;
        for (const op of Array.isArray(ops) ? ops : []) handle(op);
      } catch (e) {
        if (stopped) break;
        if (st.connected || !st.error) { st.connected = false; st.error = `Cannot reach the server: ${e?.cause?.code ?? e?.message ?? e}`; onChange(); }
        await sleep(backoff);
        backoff = Math.min(backoff * 2, 30_000);
      }
    }
  }

  void loop();

  return {
    get state() { return { ...st, busy: busy() }; },
    /** Stop asking for work. tell: say so to the server, so its runs say "turned off", not "away". */
    async stop({ tell = false, kill = false } = {}) {
      stopped = true;
      ctrl?.abort();
      if (kill) for (const j of jobs.values()) { j.gone = true; killGroup(j.child); }
      if (tell) { try { await post("/poll", { enabled: false, wait: false, ...hello, running: [...jobs.keys()] }, 8000); } catch { /* it will see it is away */ } }
    },
  };
}

/** What this computer is called, as the person named it (System Settings › General › Sharing on a Mac). */
export function computerName() {
  if (process.platform !== "darwin") return Promise.resolve(hostname().replace(/\.local$/, ""));
  return new Promise((done) => {
    execFile("/usr/sbin/scutil", ["--get", "ComputerName"], { timeout: 3000, encoding: "utf8" }, (err, out) => {
      done(!err && String(out).trim() ? String(out).trim() : hostname().replace(/\.local$/, ""));
    });
  });
}

export const thisComputer = async (appVersion) => ({ name: await computerName(), os: process.platform, arch: osArch(), appVersion });
