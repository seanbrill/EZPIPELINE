// A failed read on POST /config/content answers with a sentence, never Node's own text,
// which names the absolute path of the server's data folder.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "fs";
import http from "http";
import os from "os";
import path from "path";
import type { AddressInfo } from "net";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "ezp-cfgcontent-"));
process.env.EZP_DATA_DIR = tmp;
process.env.JWT_SECRET ??= "test-secret-long-enough-to-pass-the-boot-check-0123456789";

let server: http.Server;
let base = "";
let token = "";
let pipelinesDir = "";

before(async () => {
  const { DatabaseService } = await import("../src/services/Database.js");
  const dir = path.join(import.meta.dirname, "../src/migrations");
  for (const f of fs.readdirSync(dir).filter((n) => /^\d+_.*\.ts$/.test(n)).sort()) {
    const mod = await import(`../src/migrations/${f.replace(/\.ts$/, ".js")}`);
    const run = Object.values(mod).find((v) => typeof v === "function") as () => void;
    run();
  }
  const db = DatabaseService.getInstance().getDb();
  const id = Number(db.prepare("INSERT INTO users (username, password, is_admin) VALUES ('root', 'x', 1)").run().lastInsertRowid);
  const jwt = (await import("jsonwebtoken")).default;
  token = jwt.sign({ username: "root", id, isAdmin: true }, process.env.JWT_SECRET!, { expiresIn: 600 });

  const EZPipelineController = (await import("../src/controllers/EZPipelineController.js")).default;
  EZPipelineController.instance = { targets: [] } as unknown as typeof EZPipelineController.instance;
  pipelinesDir = (await import("../src/config/index.js")).PIPELINES_DIR;
  fs.mkdirSync(path.join(pipelinesDir, "g", "p", "pipeline.yaml"), { recursive: true });

  const express = (await import("express")).default;
  const app = express();
  app.use(express.json());
  app.use("/api", (await import("../src/routes/index.js")).default);
  server = http.createServer(app);
  await new Promise<void>((ok) => server.listen(0, "127.0.0.1", () => ok()));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

after(async () => {
  server?.closeAllConnections?.();
  await new Promise((ok) => server?.close(ok));
  fs.rmSync(tmp, { recursive: true, force: true });
});

const read = async (p: string) => {
  const r = await fetch(`${base}/api/config/content`, {
    method: "POST",
    headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
    body: JSON.stringify({ type: "yaml", path: p }),
  });
  return { status: r.status, text: await r.text() };
};

test("a missing file answers 404 naming the relative path only", async () => {
  const r = await read("g/p/missing.yaml");
  assert.equal(r.status, 404);
  const body = JSON.parse(r.text) as { error: string; message: string };
  assert.equal(body.error, "not_found");
  assert.match(body.message, /g\/p\/missing\.yaml/);
  assert.ok(!r.text.includes(pipelinesDir) && !r.text.includes(tmp));
});

test("a file that cannot be read answers 500 without the absolute path", async () => {
  const r = await read("g/p/pipeline.yaml");
  assert.equal(r.status, 500);
  const body = JSON.parse(r.text) as { error: string; message: string };
  assert.equal(body.error, "server_error");
  assert.equal(body.message, "The pipeline file could not be read.");
  assert.ok(!r.text.includes(pipelinesDir) && !r.text.includes(tmp) && !/EISDIR/.test(r.text));
});
