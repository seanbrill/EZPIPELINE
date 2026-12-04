// Storage (Phase 14): sizes split by what a person can decide about, and
// cleanups that never touch a run that is going or waiting.
import { test, describe, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import fs from "fs";
import os from "os";
import path from "path";
import Database from "better-sqlite3";
import { clearWorkspaces, deleteBackup, deleteOrphans, deleteRuns, planRuns, storageReport, forgetMeasurements } from "../src/services/storage.js";
import type { StorageContext } from "../src/services/storage.js";

const MB = 1024 * 1024;

function write(p: string, bytes: number) {
  fs.mkdirSync(path.dirname(p), { recursive: true });
  fs.writeFileSync(p, Buffer.alloc(bytes, 1));
}

function setup(): StorageContext {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "ezp-storage-"));
  const dbPath = path.join(dataDir, "app.db");
  const db = new Database(dbPath);
  db.exec(`
    CREATE TABLE builds (id TEXT PRIMARY KEY, target TEXT, status TEXT, started_at TEXT, build_number INTEGER);
    CREATE TABLE build_logs (id INTEGER PRIMARY KEY AUTOINCREMENT, build_id TEXT, message TEXT);
    CREATE TABLE build_substeps (build_id TEXT, path TEXT);
    CREATE TABLE build_artifacts (id INTEGER PRIMARY KEY AUTOINCREMENT, build_id TEXT, target TEXT, reference TEXT);
  `);
  const pipelines = [
    { id: "web", appName: "Web", group: "Acme", dir: "Acme/Web" },
    { id: "api", appName: "API", group: "Acme/Back end", dir: "Acme/Back end/API" },
  ];
  for (const p of pipelines) {
    const dir = path.join(dataDir, "pipelines", p.dir);
    write(path.join(dir, ".pipeline"), 0);
    write(path.join(dir, "pipeline.yaml"), 100);
  }
  write(path.join(dataDir, "pipelines/Acme/Web/workspace/node_modules/big.bin"), 3 * MB);
  write(path.join(dataDir, "pipelines/Acme/Back end/API/workspace/out.bin"), 1 * MB);
  write(path.join(dataDir, "app.db.before-2.0.3"), 2 * MB);
  write(path.join(dataDir, "plugins/x/bin"), 1 * MB);

  // Twelve old runs of web, the newest running; three of api, one waiting.
  const ins = db.prepare(`INSERT INTO builds (id, target, status, started_at, build_number) VALUES (?, ?, ?, ?, ?)`);
  const log = db.prepare(`INSERT INTO build_logs (build_id, message) VALUES (?, ?)`);
  const day = 86400e3;
  for (let i = 1; i <= 12; i++) {
    const id = `web-${i}`;
    ins.run(id, "web", i === 12 ? "running" : "success", new Date(Date.now() - (60 - i) * day).toISOString(), i);
    log.run(id, "x".repeat(1000));
    write(path.join(dataDir, `pipelines/Acme/Web/build-history/${id}/build.log`), 100 * 1024);
  }
  for (let i = 1; i <= 3; i++) {
    const id = `api-${i}`;
    ins.run(id, "api", i === 1 ? "paused" : "failed", new Date(Date.now() - (90 - i) * day).toISOString(), i);
    write(path.join(dataDir, `pipelines/Acme/Back end/API/build-history/${id}/build.log`), 10 * 1024);
  }
  db.prepare(`INSERT INTO build_artifacts (build_id, target, reference) VALUES ('web-2', 'web', 'r/web:2')`).run();
  // A run folder whose run is gone from the database.
  write(path.join(dataDir, "pipelines/Acme/Web/build-history/gone-1/build.log"), 50 * 1024);

  forgetMeasurements();
  return {
    dataDir, dbPath, db, logsDir: path.join(dataDir, "logs"),
    pipelines: pipelines.map((p) => ({ id: p.id, appName: p.appName, group: p.group, filePath: path.join(dataDir, "pipelines", p.dir, "pipeline.yaml") })),
  };
}

describe("storage", () => {
  let ctx: StorageContext;
  beforeEach(() => { ctx = setup(); });
  afterEach(() => { ctx.db.close(); fs.rmSync(ctx.dataDir, { recursive: true, force: true }); });

  test("workspaces and run history are their own categories, not 'pipelines'", async () => {
    const r = await storageReport(ctx, { fresh: true });
    const cat = Object.fromEntries(r.categories.map((c) => [c.id, c.bytes]));
    assert.ok(cat.workspaces >= 4 * MB, `workspaces ${cat.workspaces}`);
    assert.ok(cat.workspaces < 5 * MB);
    assert.ok(cat.history >= 12 * 100 * 1024, `history ${cat.history}`);
    assert.ok(cat.backups >= 2 * MB);
    assert.ok(cat.plugins >= 1 * MB);
    assert.ok(cat.config < 1 * MB, `config ${cat.config}: the workspaces must not be counted in it`);
    assert.equal(r.workspaces.length, 2);
    assert.equal(r.workspaces[0].name, "Web");
    assert.equal(r.workspaces[0].busy, true, "web has a run going");
    assert.equal(r.workspaces[1].busy, true, "api has a run waiting at a gate");
    assert.equal(r.history.runs, 15);
    assert.equal(r.history.orphans, 1);
    assert.deepEqual(r.backups.map((b) => b.name), ["app.db.before-2.0.3"]);
  });

  test("a workspace with a run going or waiting is never cleared", async () => {
    const r = await clearWorkspaces(ctx, { all: true });
    assert.equal(r.removed, 0);
    assert.equal(r.skipped.length, 2);
    assert.ok(fs.existsSync(path.join(ctx.dataDir, "pipelines/Acme/Web/workspace/node_modules/big.bin")));
  });

  test("an idle workspace is cleared, and only it", async () => {
    ctx.db.prepare(`UPDATE builds SET status = 'success' WHERE id = 'web-12'`).run();
    const r = await clearWorkspaces(ctx, { pipelineId: "web" });
    assert.equal(r.removed, 1);
    assert.ok(r.freed >= 3 * MB);
    assert.ok(!fs.existsSync(path.join(ctx.dataDir, "pipelines/Acme/Web/workspace")));
    assert.ok(fs.existsSync(path.join(ctx.dataDir, "pipelines/Acme/Back end/API/workspace/out.bin")));
    assert.ok(fs.existsSync(path.join(ctx.dataDir, "pipelines/Acme/Web/pipeline.yaml")));
  });

  test("old runs go, but never the newest of each pipeline, one going or waiting, or one that pushed an image", async () => {
    const plan = await planRuns(ctx, { olderThanDays: 30, keep: 3 });
    // web: 12 runs, newest 3 kept (10, 11, 12), web-2 kept for its image → 1, 3..9 = 8.
    // api: 3 runs, all within the newest 3 → none.
    assert.deepEqual(plan.ids.sort(), ["web-1", "web-3", "web-4", "web-5", "web-6", "web-7", "web-8", "web-9"].sort());
    assert.equal(plan.keptWithImages, 1);
    const r = await deleteRuns(ctx, { olderThanDays: 30, keep: 3 });
    assert.equal(r.removed, 8);
    const left = (ctx.db.prepare(`SELECT id FROM builds ORDER BY id`).all() as { id: string }[]).map((x) => x.id);
    assert.ok(left.includes("web-12") && left.includes("web-2") && left.includes("api-1"));
    assert.equal((ctx.db.prepare(`SELECT COUNT(*) AS n FROM build_logs WHERE build_id = 'web-1'`).get() as { n: number }).n, 0);
    assert.ok(!fs.existsSync(path.join(ctx.dataDir, "pipelines/Acme/Web/build-history/web-1")));
    assert.ok(fs.existsSync(path.join(ctx.dataDir, "pipelines/Acme/Web/build-history/web-11")));
    // A run is going, so the database is not compacted under it, and it says so.
    assert.match(r.note ?? "", /not compacted/);
  });

  test("keep 0 and 0 days still spares what is going or waiting", async () => {
    const r = await deleteRuns(ctx, { olderThanDays: 0, keep: 0, keepImages: false });
    const left = (ctx.db.prepare(`SELECT id FROM builds ORDER BY id`).all() as { id: string }[]).map((x) => x.id);
    assert.deepEqual(left.sort(), ["api-1", "web-12"]);
    assert.equal(r.removed, 13);
  });

  test("run folders without a run are removed; backups only by a backup's name", async () => {
    const r = await deleteOrphans(ctx);
    assert.equal(r.removed, 1);
    assert.ok(!fs.existsSync(path.join(ctx.dataDir, "pipelines/Acme/Web/build-history/gone-1")));
    assert.ok(fs.existsSync(path.join(ctx.dataDir, "pipelines/Acme/Web/build-history/web-1")));
    for (const bad of ["app.db", "../app.db.before-x", "pipelines", "plugins", ".env", ""]) {
      await assert.rejects(deleteBackup(ctx, bad), (e: any) => e.status === 400 || e.status === 404, bad);
    }
    assert.ok(fs.existsSync(ctx.dbPath));
    const b = await deleteBackup(ctx, "app.db.before-2.0.3");
    assert.ok(b.freed >= 2 * MB);
  });
});
