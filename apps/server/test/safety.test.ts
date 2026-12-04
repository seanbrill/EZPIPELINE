// What it takes to start a run (2.2.0, f190): the safety settings, read from the file, and
// who a request is from.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import fs from "fs";
import os from "os";
import path from "path";
import { fieldWarnings, normalizePipeline, safetyOf } from "../src/services/pipelineFile.js";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "ezp-safety-"));
process.env.EZP_DATA_DIR = tmp;
const { checksFor, needsPerson, refuseRun, viaOf } = await import("../src/services/safety.js");
const { issueProof } = await import("../src/services/signin.js");

test("safety: what it knows is kept, a typo is dropped and said so", () => {
  assert.deepEqual(safetyOf({ startedBy: "person", verify: ["authenticator", "passkey", "passkey", "sms"], typeToConfirm: " reset staging " }),
    { startedBy: "person", verify: ["authenticator", "passkey"], typeToConfirm: "reset staging" });
  assert.deepEqual(safetyOf({ verify: "mfa" }), { verify: ["authenticator"] });
  assert.equal(safetyOf({ startedBy: "anyone" }), null);
  assert.equal(safetyOf("person"), null);
  const p = normalizePipeline({ id: "p", appName: "P", steps: [], safety: { startedby: "person" } } as any, {});
  assert.equal("safety" in p, false);
  assert.deepEqual(fieldWarnings({ safety: { startedby: "person", verify: ["sms"] } }).map((w) => w.path), [["safety", "startedby"], ["safety", "verify"]]);
});

test("any rule means only a person; the checks in the Run dialog's order", () => {
  assert.equal(needsPerson({ appName: "P" }), false);
  assert.equal(needsPerson({ appName: "P", safety: { startedBy: "person" } }), true);
  assert.equal(needsPerson({ appName: "P", safety: { typeToConfirm: "x" } }), true);
  assert.deepEqual(checksFor({ appName: "P", safety: { verify: ["passkey", "authenticator"], typeToConfirm: "x" } }), ["passkey", "mfa", "phrase"]);
});

const req = (user: Record<string, unknown>, body: Record<string, unknown> = {}, headers: Record<string, string> = {}) => ({ user, body, headers } as any);

test("a token, an agent or the assistant is refused; a person brings the checks", () => {
  const p = { id: "p1", appName: "Reset staging", safety: { startedBy: "person" as const, verify: ["authenticator" as const], typeToConfirm: "reset staging" } };
  assert.equal(viaOf(req({ id: 1, viaToken: { id: 3 } }, {}, { "x-ezp-via": "mcp" })), "mcp");
  assert.match(refuseRun(req({ id: 1, viaToken: { id: 3 } }), p)!.body.message as string, /An API token cannot start Reset staging/);
  assert.match(refuseRun(req({ id: 1, viaToken: { id: 3 } }, {}, { "x-ezp-via": "mcp" }), p)!.body.message as string, /An agent/);
  assert.match(refuseRun(req({ id: 1 }, { via: "assistant" }), p)!.body.message as string, /The assistant/);
  const none = refuseRun(req({ id: 1 }), p)!;
  assert.equal(none.body.error, "verify_first");
  assert.deepEqual(none.body.needs, ["mfa", "phrase"]);
  const proofs = [issueProof(1, "p1", "mfa"), issueProof(1, "p1", "phrase")];
  assert.equal(refuseRun(req({ id: 1 }, { proofs }), p), null);
  assert.equal(refuseRun(req({ id: 1 }, { proofs }), p)?.body.error, "verify_first", "Run again asks again");
  assert.equal(refuseRun(req({ id: 1, viaToken: { id: 1 } }), { id: "q", appName: "Q" }), null, "no safety: as before");
});

after(() => fs.rmSync(tmp, { recursive: true, force: true }));
