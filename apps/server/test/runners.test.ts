// Runners (2.4.0, f201): the desktop app's loop (apps/desktop/electron/runner.mjs) against this
// server's hub and its routes (services/runners.ts, routes/runner.ts), over HTTP, on a database
// of its own: a run's folder with its resources, a command's output and exit, a stop, the
// commits, a computer turned off, and an op whose computer went quiet.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "child_process";
import fs from "fs";
import http from "http";
import os from "os";
import path from "path";
import type { AddressInfo } from "net";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "ezp-runners-"));
process.env.EZP_DATA_DIR = tmp;
process.env.JWT_SECRET ??= "test-secret-long-enough-to-pass-the-boot-check-0123456789";

type R = typeof import("../src/services/runners.js");
let r: R;
let server: http.Server;
let base = "";
let loop: any;
let runnerId = "";
let secret = "";
const runsDir = path.join(tmp, "runs");

before(async () => {
  const { DatabaseService } = await import("../src/services/Database.js");
  const { migrateBuildTriggeredBy } = await import("../src/migrations/009_build_triggered_by.js");
  const { migrateBuildProvenance } = await import("../src/migrations/010_build_provenance.js");
  const { migrateV2Groundwork } = await import("../src/migrations/013_v2_groundwork.js");
  const { migrateRunners } = await import("../src/migrations/024_runners.js");
  for (const m of [migrateBuildTriggeredBy, migrateBuildProvenance, migrateV2Groundwork, migrateRunners]) m();
  migrateRunners(); // twice is fine
  const db = DatabaseService.getInstance().getDb();
  const ann = Number(db.prepare("INSERT INTO users (username, password, is_admin) VALUES ('ann', 'x', 0)").run().lastInsertRowid);

  r = await import("../src/services/runners.js");
  const made = r.createRunner(ann, { name: "Ann's Mac", os: "darwin", arch: "arm64", appVersion: "2.4.0" });
  runnerId = made.runner.id;
  secret = made.secret;

  const express = (await import("express")).default;
  const runnerRoutes = (await import("../src/routes/runner.js")).default;
  const app = express();
  app.use(express.json({ limit: "8mb" }));
  app.use("/api", runnerRoutes);
  server = http.createServer(app);
  await new Promise<void>((ok) => server.listen(0, "127.0.0.1", () => ok()));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

  const { createLoop } = await import("../../desktop/electron/runner.mjs" as string);
  loop = createLoop({ base: () => base, secret, runsDir, env: async () => ({ ...process.env }), hello: { os: "darwin", arch: "arm64", appVersion: "2.4.0" } });
  for (let i = 0; i < 50 && r.runnerState(runnerId) !== "ready"; i++) await new Promise((ok) => setTimeout(ok, 50));
});

after(async () => {
  await loop?.stop();
  r?.resetHub();
  server?.closeAllConnections?.();
  await new Promise((ok) => server?.close(ok));
  fs.rmSync(tmp, { recursive: true, force: true });
});

test("a secret is shown once and kept as a hash; a wrong one is nobody", () => {
  assert.match(secret, /^ezr_[A-Za-z0-9_-]{43}$/);
  const row = r.getRunner(runnerId)!;
  assert.notEqual(row.secret_hash, secret);
  assert.ok(!row.secret_hash.includes(secret.slice(4, 20)));
  assert.equal(r.runnerBySecret(secret)?.id, runnerId);
  assert.equal(r.runnerBySecret(secret.slice(0, -1) + (secret.endsWith("A") ? "B" : "A")), null);
  assert.equal(r.runnerBySecret("ezp_something"), null);
});

test("a computer that asks for work is ready, and says what it is", () => {
  assert.equal(r.runnerState(runnerId), "ready");
  const v = r.viewOf(r.getRunner(runnerId)!);
  assert.equal(v.state, "ready");
  assert.equal(v.owner.username, "ann");
  assert.ok(r.runnerEnvNames(runnerId).includes("PATH"), "its variables' names, for a failure's unset check");
});

test("prepare: the pipeline's folder, emptied for a new run, its resources written in, keys 0600", async () => {
  const files = [
    { path: "config/app.json", data: Buffer.from('{"a":1}').toString("base64"), mode: 0o644 },
    { path: "deploy.pem", data: Buffer.from("KEY").toString("base64"), mode: 0o600 },
  ];
  const first = await r.send(runnerId, { type: "prepare", pipeline: { id: "p-1", name: "Mac build" }, clean: true, files }).done;
  const ws = first.workspace as string;
  assert.equal(ws, path.join(runsDir, "p-1", "workspace"));
  assert.equal(fs.readFileSync(path.join(ws, "resources/config/app.json"), "utf8"), '{"a":1}');
  assert.equal(fs.statSync(path.join(ws, "resources/deploy.pem")).mode & 0o777, 0o600);
  assert.equal(fs.readFileSync(path.join(runsDir, "p-1", "pipeline.txt"), "utf8").trim(), "Mac build");

  fs.writeFileSync(path.join(ws, "left-by-the-last-run.txt"), "x");
  await r.send(runnerId, { type: "prepare", pipeline: { id: "p-1", name: "Mac build" }, clean: false, files: [] }).done;
  assert.ok(fs.existsSync(path.join(ws, "left-by-the-last-run.txt")), "a run that carries on keeps its folder");
  await r.send(runnerId, { type: "prepare", pipeline: { id: "p-1", name: "Mac build" }, clean: true, files: [] }).done;
  assert.ok(!fs.existsSync(path.join(ws, "left-by-the-last-run.txt")), "a new run starts empty");

  await assert.rejects(
    r.send(runnerId, { type: "prepare", pipeline: { id: "p-1", name: "x" }, clean: false, files: [{ path: "../../escape.txt", data: "", mode: 0o644 }] }).done,
    /leaves its folder/,
  );
  assert.ok(!fs.existsSync(path.join(runsDir, "escape.txt")));
});

test("exec: the output comes back a line at a time, stdout and stderr, and the exit code", async () => {
  const lines: Array<[string, string]> = [];
  const cwd = path.join(runsDir, "p-1", "workspace");
  const res = await r.send(runnerId, {
    type: "exec", shell: "/bin/bash", cwd, env: { GREETING: "hello from the run" },
    command: 'echo "$GREETING"; echo "to stderr" >&2; printf "no newline"; pwd >/dev/null; exit 3',
  }, { onLine: (s, t) => lines.push([s, t]) }).done;
  assert.deepEqual(res, { code: 3, signal: null });
  assert.deepEqual(lines.filter(([s]) => s === "stdout").map(([, t]) => t), ["hello from the run", "no newline"]);
  assert.deepEqual(lines.filter(([s]) => s === "stderr").map(([, t]) => t), ["to stderr"]);
});

test("exec: in its folder, with the computer's own variables under the run's", async () => {
  const lines: string[] = [];
  const cwd = path.join(runsDir, "p-1", "workspace", "sub");
  const res = await r.send(runnerId, { type: "exec", shell: null, cwd, env: { HOME: "/run-says-home" }, command: "pwd; echo $HOME; test -n \"$PATH\" && echo has-path" },
    { onLine: (_s, t) => lines.push(t) }).done;
  assert.equal(res.code, 0);
  assert.equal(fs.realpathSync(lines[0]), fs.realpathSync(cwd), "a folder that is not there yet is made");
  assert.equal(lines[1], "/run-says-home");
  assert.equal(lines[2], "has-path");
});

test("exec: a shell that is not there says so", async () => {
  const res = await r.send(runnerId, { type: "exec", shell: "/no/such/shell", cwd: runsDir, env: {}, command: "true" }).done;
  assert.equal(res.errno, "ENOENT");
  assert.match(res.error, /ENOENT/);
});

test("abort stops the whole process group, children too", async () => {
  const pidFile = path.join(tmp, "child.pid");
  const lines: string[] = [];
  const { id, done } = r.send(runnerId, {
    type: "exec", shell: "/bin/bash", cwd: runsDir, env: {},
    command: `sleep 60 & echo $! > ${pidFile}; echo started; wait`,
  }, { onLine: (_s, t) => lines.push(t) });
  for (let i = 0; i < 100 && !lines.includes("started"); i++) await new Promise((ok) => setTimeout(ok, 50));
  const child = Number(fs.readFileSync(pidFile, "utf8"));
  r.abortOp(runnerId, id);
  const res = await done;
  assert.equal(res.signal, "SIGTERM");
  await new Promise((ok) => setTimeout(ok, 200));
  assert.throws(() => process.kill(child, 0), "the sleep it started is gone too");
});

test("commits: the range since the last good run, from the folder's repository", async () => {
  const ws = path.join(runsDir, "p-2", "workspace");
  const repo = path.join(ws, "app");
  fs.mkdirSync(repo, { recursive: true });
  const g = (...a: string[]) => execFileSync("git", ["-C", repo, "-c", "user.name=T", "-c", "user.email=t@example.com", ...a], { encoding: "utf8" }).trim();
  g("init", "-q");
  for (const m of ["one", "two", "three"]) { fs.writeFileSync(path.join(repo, m), m); g("add", "."); g("commit", "-q", "-m", m); }
  const first = g("rev-list", "--max-parents=0", "HEAD");
  const { ProvenanceService } = await import("../src/services/ProvenanceService.js");
  const res = await r.send(runnerId, { type: "commits", workspace: ws, previous: first, format: ProvenanceService.LOG_FORMAT }).done;
  assert.equal(res.headSha, g("rev-parse", "HEAD"));
  assert.deepEqual(ProvenanceService.parseLog(res.raw).map((c) => c.subject), ["three", "two"]);
  const none = await r.send(runnerId, { type: "commits", workspace: path.join(runsDir, "p-1", "workspace"), previous: null, format: ProvenanceService.LOG_FORMAT }).done;
  assert.deepEqual(none, { headSha: null, raw: "" });
});

test("output for a run nobody waits for any more is refused, so the computer stops it", async () => {
  const res = await fetch(`${base}/api/runner/ops/not-an-op/output`, { method: "POST", headers: { authorization: `Bearer ${secret}`, "content-type": "application/json" }, body: JSON.stringify({ lines: [["o", "x"]] }) });
  assert.equal(res.status, 410);
  const nobody = await fetch(`${base}/api/runner/poll`, { method: "POST", headers: { authorization: "Bearer ezr_" + "x".repeat(43), "content-type": "application/json" }, body: "{}" });
  assert.equal(nobody.status, 401);
});

test("an op whose computer said nothing for LOST_MS fails, and says why", async () => {
  const { done } = r.send("not-a-runner", { type: "commits", workspace: "/x", previous: null, format: "%H" });
  r.sweep(Date.now() + r.LOST_MS + 1000);
  await assert.rejects(done, (e: Error) => e instanceof r.RunnerLost && /Lost touch/.test(e.message));
});

test("turned off in the app, it is off; then away once it stops asking", async () => {
  await loop.stop({ tell: true });
  assert.equal(r.runnerState(runnerId), "off");
  assert.match(r.whyWaiting("off", "Ann's Mac"), /turned off on Ann's Mac/);
  r.updateRunner(runnerId, { enabled: true });
  r.resetHub();
  assert.equal(r.runnerState(runnerId), "away");
  assert.match(r.whyWaiting("away", "Ann's Mac"), /not answering/);
});

test("where a pipeline runs: set, read, back to this server; a removed computer leaves it saying so", () => {
  r.setPlacement("pipe-a", runnerId, 1);
  assert.equal(r.placementOf("pipe-a")?.runnerId, runnerId);
  assert.equal(r.placements().get("pipe-a"), runnerId);
  r.setPlacement("pipe-a", null, 1);
  assert.equal(r.placementOf("pipe-a"), null);
  assert.throws(() => r.setPlacement("pipe-a", "no-such", 1), /No such computer/);
  const other = r.createRunner(r.getRunner(runnerId)!.user_id, { name: "Spare" });
  r.setPlacement("pipe-b", other.runner.id, 1);
  r.deleteRunner(other.runner.id);
  assert.deepEqual(r.placementOf("pipe-b"), { runnerId: other.runner.id, runner: null });
  assert.equal(r.runnerState(other.runner.id), "gone");
});

test("resources for a computer: every layer, the inner one winning, keys 0600, too much refused", () => {
  const a = path.join(tmp, "layers/a"), b = path.join(tmp, "layers/b");
  fs.mkdirSync(path.join(a, "sub"), { recursive: true }); fs.mkdirSync(b, { recursive: true });
  fs.writeFileSync(path.join(a, "same.txt"), "outer"); fs.writeFileSync(path.join(b, "same.txt"), "inner");
  fs.writeFileSync(path.join(a, "sub/id_rsa"), "k", { mode: 0o644 });
  const files = r.collectResourceFiles([a, b]);
  const by = new Map(files.map((f) => [f.path, f]));
  assert.equal(Buffer.from(by.get("same.txt")!.data, "base64").toString(), "inner");
  assert.equal(by.get("sub/id_rsa")!.mode, 0o600);
  fs.writeFileSync(path.join(b, "big.bin"), Buffer.alloc(11 * 1024 ** 2));
  assert.throws(() => r.collectResourceFiles([a, b]), /up to 10 MB/);
});

test("an op nobody picks up goes back, so its run can wait again", async () => {
  const { done } = r.send("not-a-runner", { type: "prepare", pipeline: { id: "x" }, clean: true, files: [] }, { pickupMs: r.PICKUP_MS });
  r.sweep(Date.now() + r.PICKUP_MS + 1000);
  await assert.rejects(done, (e: Error) => e instanceof r.NotPickedUp);
});
