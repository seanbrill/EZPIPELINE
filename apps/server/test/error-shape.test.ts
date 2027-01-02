// Every error a route answers is { error: "snake_case_code", message: "A sentence." }
// (docs/development.md). One real request per route file checks the answer over HTTP;
// a scan of the sources catches a route that goes back to putting the sentence in `error`.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "fs";
import http from "http";
import os from "os";
import path from "path";
import type { AddressInfo } from "net";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "ezp-errshape-"));
process.env.EZP_DATA_DIR = tmp;
process.env.JWT_SECRET ??= "test-secret-long-enough-to-pass-the-boot-check-0123456789";

let server: http.Server;
let base = "";
let token = "";

before(async () => {
  const { DatabaseService } = await import("../src/services/Database.js");
  // Every migration, oldest first, as the server runs them at start.
  const dir = path.join(import.meta.dirname, "../src/migrations");
  for (const f of fs.readdirSync(dir).filter((n) => /^\d+_.*\.ts$/.test(n)).sort()) {
    const mod = await import(`../src/migrations/${f.replace(/\.ts$/, ".js")}`);
    const run = Object.values(mod).find((v) => typeof v === "function") as () => void;
    run();
  }
  const db = DatabaseService.getInstance().getDb();
  const id = Number(db.prepare("INSERT INTO users (username, password, is_admin) VALUES ('ann', 'x', 0)").run().lastInsertRowid);
  const jwt = (await import("jsonwebtoken")).default;
  token = jwt.sign({ username: "ann", id, isAdmin: false }, process.env.JWT_SECRET!, { expiresIn: 600 });

  // No pipelines are loaded here: the pipeline routes look one up and find none.
  const EZPipelineController = (await import("../src/controllers/EZPipelineController.js")).default;
  EZPipelineController.instance = { targets: [] } as unknown as typeof EZPipelineController.instance;

  const express = (await import("express")).default;
  const app = express();
  app.use(express.json());
  app.use("/api/agent", (await import("../src/routes/agent.js")).default);
  app.use("/api/terminal", (await import("../src/routes/terminal.js")).default);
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

const ask = async (method: string, p: string, auth: string | null = `Bearer ${token}`, body?: unknown) => {
  const r = await fetch(`${base}/api${p}`, { method, headers: { ...(auth ? { authorization: auth } : {}), "content-type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });
  return { status: r.status, body: await r.json() as { error?: unknown; message?: unknown } };
};

// One failing request per route file: [file, method, path, auth (default: a signed-in non-admin), body, status].
const CASES: [string, string, string, string | null, unknown, number][] = [
  ["agent.ts", "GET", "/agent/config", null, undefined, 401],
  ["terminal.ts", "POST", "/terminal/input", "Bearer nope", undefined, 401],
  ["globalEnv.ts", "GET", "/global-env/keys", `Bearer ${"x"}`, undefined, 401],
  ["groupEnv.ts", "GET", "/group-env/ops/keys", undefined, undefined, 403],
  ["gitCredentials.ts", "GET", "/git-credentials/ops", undefined, undefined, 403],
  ["setup.ts", "GET", "/settings/general", undefined, undefined, 403],
  ["me.ts", "GET", "/admin/api-tokens", undefined, undefined, 403],
  ["bundle.ts", "GET", "/data", undefined, undefined, 403],
  ["runner.ts", "POST", "/runner/poll", null, {}, 401],
  ["desktop.ts", "GET", "/desktop/state", undefined, undefined, 404],
  ["webhooks.ts", "DELETE", "/me/webhooks/999", undefined, undefined, 404],
  ["runners.ts", "DELETE", "/runners/nobody", undefined, undefined, 404],
  ["pipelineAdmin.ts", "DELETE", "/pipelines/nobody", undefined, {}, 404],
  ["environments.ts", "PUT", "/environments", undefined, {}, 403],
  ["phone.ts", "POST", "/phone/redeem", null, {}, 400],
  ["selfhost.ts", "GET", "/selfhost", undefined, undefined, 403],
  ["signin.ts", "POST", "/me/totp/confirm", undefined, {}, 400],
  ["layers.ts", "PUT", "/env", undefined, {}, 400],
  ["index.ts", "GET", "/builds/nobody/logs", undefined, undefined, 404],
];

for (const [file, method, p, auth, body, status] of CASES) {
  test(`${file}: ${method} ${p} answers { error: code, message: sentence }`, async () => {
    const r = await ask(method, p, auth === undefined ? `Bearer ${token}` : auth, body);
    assert.equal(r.status, status, JSON.stringify(r.body));
    assert.match(String(r.body.error), /^[a-z][a-z0-9_]*$/, "a code, not a sentence");
    assert.equal(typeof r.body.message, "string");
    assert.ok((r.body.message as string).length > 3 && r.body.message !== r.body.error, "a sentence");
  });
}

test("no route file answers an error with a sentence in `error` or without a message", () => {
  const dir = path.join(import.meta.dirname, "../src/routes");
  const bad: string[] = [];
  for (const f of fs.readdirSync(dir).filter((n) => n.endsWith(".ts"))) {
    const src = fs.readFileSync(path.join(dir, f), "utf8");
    // Every status(4xx or 5xx).json({ ... }) up to the matching close must carry a message.
    for (const m of src.matchAll(/status\([^)]*\)(?:\.type\([^)]*\))?\.json\(\{([^\n]*?)\}\)/g)) {
      const b = m[1];
      if (/\berror:/.test(b) && !/\bmessage:/.test(b)) bad.push(`${f}: ${m[0].slice(0, 90)}`);
    }
  }
  assert.deepEqual(bad, []);
});
