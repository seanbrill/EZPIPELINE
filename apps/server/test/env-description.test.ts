// A variable's description saved without its value (FileFreak's request, 2.4.3): over HTTP, with
// an API token that may change variables but not see secrets, through the audit log as the app
// mounts it, and through the MCP tool. Describing a secret leaves its line byte for byte and
// reveals nothing.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "fs";
import http from "http";
import os from "os";
import path from "path";
import type { AddressInfo } from "net";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "ezp-env-desc-"));
process.env.EZP_DATA_DIR = tmp;
process.env.JWT_SECRET ??= "test-secret-long-enough-to-pass-the-boot-check-0123456789";

let server: http.Server;
let base = "";
let token = "";
let db: any;
const globalFile = path.join(tmp, ".env.global");
const groupFile = path.join(tmp, "pipelines", "Apps", ".env.group");
// A secret whose value encode() would escape differently if it were ever written back.
const BEFORE = '# @secret\nPASSPHRASE="a\\b \\"q\\""\nREGION=eu-west\n';

before(async () => {
  // Listening first: the MCP tools call this API back on PORT, read when config is first imported.
  let handler: http.RequestListener = (_q, r) => { r.statusCode = 503; r.end(); };
  server = http.createServer((q, r) => handler(q, r));
  await new Promise<void>((ok) => server.listen(0, "127.0.0.1", () => ok()));
  const port = (server.address() as AddressInfo).port;
  process.env.PORT = String(port);
  base = `http://127.0.0.1:${port}`;

  const { DatabaseService } = await import("../src/services/Database.js");
  const { migrateToGranularPermissions } = await import("../src/migrations/001_granular_permissions.js");
  const { migrateCanManageUsers } = await import("../src/migrations/003_can_manage_users.js");
  const { migrateV2Groundwork } = await import("../src/migrations/013_v2_groundwork.js");
  const { migrateApiTokens } = await import("../src/migrations/015_api_tokens.js");
  const { migrateTokenScopes } = await import("../src/migrations/018_token_scopes.js");
  for (const m of [migrateToGranularPermissions, migrateCanManageUsers, migrateV2Groundwork, migrateApiTokens, migrateTokenScopes]) m();
  db = DatabaseService.getInstance().getDb();
  const ann = Number(db.prepare("INSERT INTO users (username, password, is_admin) VALUES ('ann', 'x', 1)").run().lastInsertRowid);
  const { createToken } = await import("../src/services/apiTokens.js");
  const { NO_GRANT } = await import("../src/services/tokenScopes.js");
  token = createToken(ann, "FileFreak", { ...NO_GRANT, variables: 2 }, null).token;
  fs.writeFileSync(globalFile, BEFORE);
  fs.mkdirSync(path.dirname(groupFile), { recursive: true });
  fs.writeFileSync(groupFile, "UPLOAD_URL=https://x.test/up\n");

  const express = (await import("express")).default;
  const { AuditService } = await import("../src/services/AuditService.js");
  const layers = (await import("../src/routes/layers.js")).default;
  const mcp = (await import("../src/routes/mcp.js")).default;
  const app = express();
  app.use(express.json());
  app.use("/api", AuditService.getInstance().middleware());
  app.use("/api", layers);
  app.use("/api", mcp);
  handler = app;
});

after(async () => {
  server?.closeAllConnections?.();
  await new Promise((ok) => server?.close(ok));
  fs.rmSync(tmp, { recursive: true, force: true });
});

const send = async (method: string, p: string, body: unknown) => {
  const r = await fetch(`${base}/api${p}`, { method, headers: { authorization: `Bearer ${token}`, "content-type": "application/json" }, body: JSON.stringify(body) });
  return { status: r.status, body: await r.json() as any };
};
// The audit middleware writes when a response finishes; give it the moment.
const audit = async () => { await new Promise((r) => setTimeout(r, 50)); return db.prepare("SELECT action, status, detail FROM audit_events ORDER BY id").all() as { action: string; status: number; detail: string | null }[]; };

test("describing a secret leaves its line byte for byte, with a token that cannot see secrets", async () => {
  const r = await send("PUT", "/env/description", { layer: "global", key: "PASSPHRASE", description: "The signing key's passphrase" });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(fs.readFileSync(globalFile, "utf8"), '# @description The signing key\'s passphrase\n# @secret\nPASSPHRASE="a\\b \\"q\\""\nREGION=eu-west\n');
  assert.equal(JSON.stringify(r.body).includes("a\\b"), false, "no value in the answer");

  const removed = await send("PUT", "/env/description", { layer: "global", key: "PASSPHRASE", description: null });
  assert.equal(removed.status, 200);
  assert.equal(fs.readFileSync(globalFile, "utf8"), BEFORE);
});

test("the audit log says the key and that its description changed, and records no reveal", async () => {
  const events = await audit();
  const mine = events.filter((e) => e.action === "PUT /env/description");
  assert.equal(mine.length, 2);
  assert.deepEqual(JSON.parse(mine[0].detail!).key, "PASSPHRASE");
  assert.ok(!events.some((e) => e.action.includes("reveal")), "nothing revealed");
  assert.ok(!events.some((e) => (e.detail ?? "").includes("a\\\\b")), "no value in the log");
});

test("a key that does not exist answers 404, and a new key without a value is still a 400", async () => {
  const missing = await send("PUT", "/env/description", { layer: "global", key: "NOPE", description: "x" });
  assert.equal(missing.status, 404);
  assert.equal(fs.readFileSync(globalFile, "utf8"), BEFORE);
  const noValue = await send("PUT", "/env", { layer: "global", key: "NEW_ONE", description: "x" });
  assert.equal(noValue.status, 400);
  assert.match(noValue.body.message, /PUT \/env\/description/);
  assert.ok(!fs.readFileSync(globalFile, "utf8").includes("NEW_ONE"));
});

test("the token still cannot reveal the secret", async () => {
  const r = await send("POST", "/env/reveal", { layer: "global", key: "PASSPHRASE" });
  assert.equal(r.status, 403);
});

const tool = async (name: string, args: Record<string, unknown>) => {
  const r = await fetch(`${base}/api/mcp`, {
    method: "POST",
    headers: { authorization: `Bearer ${token}`, "content-type": "application/json", accept: "application/json, text/event-stream" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }),
  });
  const body = await r.json() as any;
  return { isError: !!body.result?.isError, text: String(body.result?.content?.[0]?.text ?? JSON.stringify(body)) };
};

test("MCP: describe_env_var on a group and app-wide, the value untouched", async () => {
  const group = await tool("describe_env_var", { group: "Apps", key: "UPLOAD_URL", description: "Where builds are uploaded" });
  assert.equal(group.isError, false, group.text);
  assert.equal(fs.readFileSync(groupFile, "utf8"), "# @description Where builds are uploaded\nUPLOAD_URL=https://x.test/up\n");

  const global = await tool("describe_env_var", { global: true, key: "PASSPHRASE", description: "Signs the build" });
  assert.equal(global.isError, false, global.text);
  assert.equal(fs.readFileSync(globalFile, "utf8"), "# @description Signs the build\n" + BEFORE);
  assert.ok(!global.text.includes("a\\b"), "no value in the answer");

  const missing = await tool("describe_env_var", { group: "Apps", key: "NOPE", description: "x" });
  assert.equal(missing.isError, true);
  assert.match(missing.text, /No such variable/);

  const both = await tool("describe_env_var", { group: "Apps", global: true, key: "UPLOAD_URL", description: "x" });
  assert.equal(both.isError, true);
  assert.match(both.text, /exactly one/);
});
