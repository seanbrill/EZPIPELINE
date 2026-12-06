// Webhooks (2.3.0, f200): signed so a receiver can check them, sent once per run and event,
// tried again for an hour, only about pipelines their person may see, gone with the token
// that made them, and never pointed at a cloud's metadata service.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import crypto from "crypto";
import fs from "fs";
import http from "http";
import os from "os";
import path from "path";
import type { AddressInfo } from "net";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "ezp-webhooks-"));
process.env.EZP_DATA_DIR = tmp;
process.env.JWT_SECRET ??= "test-secret-long-enough-to-pass-the-boot-check-0123456789";

type W = typeof import("../src/services/webhooks.js");
let w: W;
before(async () => { w = await import("../src/services/webhooks.js"); });

test("the signature is sha256= and the HMAC of the body with the whole secret", () => {
  const body = JSON.stringify({ event: "run.finished", run: { id: "r1" } });
  const secret = "whsec_test";
  const want = "sha256=" + crypto.createHmac("sha256", secret).update(body).digest("hex");
  assert.equal(w.sign(body, secret), want);
  assert.ok(w.verify(body, secret, want));
  assert.ok(!w.verify(body.replace("r1", "r2"), secret, want), "a changed body");
  assert.ok(!w.verify(body, "whsec_other", want), "another secret");
  assert.ok(!w.verify(body, secret, undefined));
  assert.match(w.newSecret(), /^whsec_[A-Za-z0-9_-]{43}$/);
});

test("the secret is sealed at rest, and a changed byte will not open", () => {
  const s = w.newSecret();
  const sealed = w.seal(s);
  assert.ok(!sealed.includes(s));
  assert.equal(w.unseal(sealed), s);
  const parts = sealed.split(":");
  const body = Buffer.from(parts[4], "base64"); body[0] ^= 1; parts[4] = body.toString("base64");
  assert.equal(w.unseal(parts.join(":")), null);
  assert.equal(w.unseal("plain"), null);
});

test("link-local addresses are refused; loopback and private ones are not", () => {
  for (const ip of ["169.254.169.254", "169.254.0.1", "::ffff:169.254.169.254", "fe80::1", "FE80::abcd", "fd00:ec2::254", "0.0.0.0", "::"]) assert.ok(w.refusedAddress(ip), ip);
  for (const ip of ["127.0.0.1", "10.0.0.5", "172.17.0.1", "192.168.1.20", "::1", "8.8.8.8", "fd12::1"]) assert.equal(w.refusedAddress(ip), null, ip);
});

test("an address is http or https, without a password, not link-local", () => {
  assert.equal(w.checkUrl(" https://example.com/hook "), "https://example.com/hook");
  assert.equal(w.checkUrl("http://host.docker.internal:7300/hooks/ezpipeline"), "http://host.docker.internal:7300/hooks/ezpipeline");
  assert.equal(w.checkUrl("http://127.0.0.1:7300/x"), "http://127.0.0.1:7300/x");
  for (const bad of ["", "example.com", "ftp://example.com/x", "file:///etc/passwd", "https://u:p@example.com/", "http://169.254.169.254/latest/meta-data", "http://[fe80::1]/x", "https://" + "a".repeat(2000) + ".com"]) {
    assert.throws(() => w.checkUrl(bad), (e: any) => e.status === 400, bad);
  }
});

test("tries: 10 s, 30 s, 1, 2, 5, 10 minutes, then every 15, until the hour is up", () => {
  const t0 = 0;
  const at: number[] = [t0];
  let now = t0;
  for (let tries = 1; ; tries++) {
    const next = w.nextTry(t0, tries, now);
    if (next == null) break;
    at.push(next); now = next;
  }
  assert.deepEqual(at.map((x) => x / 1000), [0, 10, 40, 100, 220, 520, 1120, 2020, 2920]);
  assert.ok(at.every((x) => x - t0 <= w.GIVE_UP_MS));
});

test("which status change is which event", () => {
  assert.equal(w.eventOf({ id: "r", status: "running", prior: null }), "run.started");
  assert.equal(w.eventOf({ id: "r", status: "running", prior: "paused" }), null, "going on after a gate");
  assert.equal(w.eventOf({ id: "r", status: "paused", prior: "running" }), "run.waiting_approval");
  for (const s of ["success", "failed", "aborted", "error"]) assert.equal(w.eventOf({ id: "r", status: s, prior: "running" }), "run.finished", s);
  assert.equal(w.eventOf({ id: "r", status: "pending", prior: null }), null);
});

const row = (o: Partial<import("../src/services/webhooks.js").BuildRow> = {}) => ({
  id: "run-1", target: "ff-prod", status: "running", build_number: 160, started_at: "2026-12-06T13:57:31.000Z", ended_at: null,
  error: null, step_timings: null, triggered_by: "admin", trigger_via: "mcp", commit_sha: "104cdc1aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa", commits: JSON.stringify([{ sha: "104cdc1aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa", subject: "Fix the thing" }]), ...o,
});
const ff = { name: "FileFreak deploy (prod)", group: "FileFreak", steps: [{ name: "Build" }, { name: "Approve prod", type: "approval" }, { name: "Deploy" }] };

test("the run, as each event tells it", () => {
  const waiting = w.runPayload("run.waiting_approval", row({ status: "paused", step_timings: JSON.stringify({ Build: { status: "success" }, "Approve prod": { status: "pending" } }) }), ff, "https://ezp.example");
  assert.equal(waiting.status, "waiting");
  assert.deepEqual(waiting.waitingAt, { step: "Approve prod", kind: "approval" });
  assert.equal(waiting.url, "https://ezp.example/runs/run-1");
  assert.equal(waiting.finishedAt, null);
  assert.equal(waiting.commit, "104cdc1aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa");
  assert.equal(waiting.commitMessage, "Fix the thing");
  assert.equal(waiting.pipeline, "FileFreak deploy (prod)");
  assert.equal(waiting.number, 160);

  const failed = w.runPayload("run.finished", row({ status: "error", error: "exit 2 in Deploy\nmore lines", ended_at: "2026-12-06T14:12:03.000Z" }), ff, null);
  assert.equal(failed.status, "failed");
  assert.equal(failed.error, "exit 2 in Deploy");
  assert.equal(failed.finishedAt, "2026-12-06T14:12:03.000Z");
  assert.equal(failed.url, null);

  const started = w.runPayload("run.started", row(), ff, "https://ezp.example");
  assert.equal(started.status, "running");
  assert.equal("waitingAt" in started, false);
  assert.equal("error" in started, false);
});

/* ── Sending ────────────────────────────────────────────────────────────── */

interface Got { url: string; headers: http.IncomingHttpHeaders; body: string }
let receiver: http.Server;
let base = "";
const got: Got[] = [];
let answer = 200;
before(async () => {
  receiver = http.createServer((req, res) => {
    let b = "";
    req.on("data", (c) => { b += c; });
    req.on("end", () => {
      if (req.url === "/hang") return; // never answers
      got.push({ url: String(req.url), headers: req.headers, body: b });
      if (req.url === "/moved") { res.writeHead(302, { Location: "http://169.254.169.254/" }); res.end(); return; }
      res.writeHead(req.url === "/fail" ? 500 : answer); res.end("ok");
    });
  });
  await new Promise<void>((r) => receiver.listen(0, "127.0.0.1", () => r()));
  base = `http://127.0.0.1:${(receiver.address() as AddressInfo).port}`;
});
after(() => { receiver.closeAllConnections(); receiver.close(); });

test("post: the body as given, a 2xx is delivered, a redirect is not followed, no answer is a timeout", async () => {
  got.length = 0;
  const ok = await w.post(`${base}/hook`, '{"a":1}', { "X-EZP-Event": "ping" });
  assert.equal(ok.status, 200); assert.equal(ok.error, null);
  assert.equal(got[0].body, '{"a":1}');
  assert.equal(got[0].headers["content-type"], "application/json");
  assert.equal(got[0].headers["x-ezp-event"], "ping");
  assert.match(String(got[0].headers["user-agent"]), /^EZPipeline-Webhooks\//);

  const moved = await w.post(`${base}/moved`, "{}", {});
  assert.equal(moved.status, 302); assert.match(String(moved.error), /redirects are not followed/);
  assert.equal(got.length, 2, "only the first address was asked");

  const hang = await w.post(`${base}/hang`, "{}", {}, 300);
  assert.equal(hang.status, null); assert.match(String(hang.error), /No answer/);

  const closed = http.createServer(); await new Promise<void>((r) => closed.listen(0, "127.0.0.1", () => r()));
  const port = (closed.address() as AddressInfo).port; closed.close();
  const refused = await w.post(`http://127.0.0.1:${port}/`, "{}", {});
  assert.equal(refused.status, null); assert.match(String(refused.error), /Connection refused/);

  const meta = await w.post("http://169.254.169.254/latest/meta-data", "{}", {});
  assert.equal(meta.status, null); assert.match(String(meta.error), /refused: a link-local/);
});

/* ── End to end, on a database of its own ───────────────────────────────── */

test("a run that waits at a gate and finishes: waiting first, finished once, signed, only for those who may see it", async () => {
  const { DatabaseService } = await import("../src/services/Database.js");
  const { migrateBuildTriggeredBy } = await import("../src/migrations/009_build_triggered_by.js");
  const { migrateBuildProvenance } = await import("../src/migrations/010_build_provenance.js");
  const { migrateV2Groundwork } = await import("../src/migrations/013_v2_groundwork.js");
  const { migrateApiTokens } = await import("../src/migrations/015_api_tokens.js");
  const { migrateTokenScopes } = await import("../src/migrations/018_token_scopes.js");
  const { migrateTriggerVia } = await import("../src/migrations/020_trigger_via.js");
  const { migrateWebhooks } = await import("../src/migrations/023_webhooks.js");
  const { emitRunEvent } = await import("../src/services/runEvents.js");
  const { createToken } = await import("../src/services/apiTokens.js");
  const db = DatabaseService.getInstance().getDb();
  for (const m of [migrateBuildTriggeredBy, migrateBuildProvenance, migrateV2Groundwork, migrateApiTokens, migrateTokenScopes, migrateTriggerVia, migrateWebhooks]) m();
  const ann = Number(db.prepare("INSERT INTO users (username, password, is_admin) VALUES ('ann', 'x', 0)").run().lastInsertRowid);
  const bob = Number(db.prepare("INSERT INTO users (username, password, is_admin) VALUES ('bob', 'x', 0)").run().lastInsertRowid);

  // Ann sees ff-prod; Bob sees nothing.
  const stop = w.startWebhooks({ pipeline: (id) => (id === "ff-prod" || id === "other" ? ff : null), may: (u, p) => u === ann && p !== "secret-pipeline" });
  try {
    got.length = 0; answer = 200;
    const a = w.createWebhook({ userId: ann }, { url: `${base}/ann`, events: ["run.finished", "run.waiting_approval"] });
    const only = w.createWebhook({ userId: ann }, { url: `${base}/only-other`, events: ["run.finished"], pipelines: ["other"] });
    w.createWebhook({ userId: bob }, { url: `${base}/bob`, events: ["run.finished", "run.waiting_approval", "run.started"] });
    assert.match(a.secret, /^whsec_/);
    assert.equal(a.webhook.madeBy, null);
    assert.equal(only.webhook.pipelines?.[0], "other");
    assert.ok(!JSON.stringify(w.listWebhooks({ userId: ann })).includes(a.secret), "the secret is not listed");

    db.prepare("INSERT INTO builds (id, target, status, version, started_at, build_number, step_timings) VALUES ('run-9', 'ff-prod', 'paused', '1', ?, 9, ?)")
      .run(new Date().toISOString(), JSON.stringify({ "Approve prod": { status: "pending" } }));
    await w.onRun({ id: "run-9", status: "paused", prior: "running" });
    db.prepare("UPDATE builds SET status = 'success', ended_at = ? WHERE id = 'run-9'").run(new Date().toISOString());
    emitRunEvent({ id: "run-9", status: "success", prior: "running" });
    emitRunEvent({ id: "run-9", status: "failed", prior: "success" }); // written twice: still one run.finished
    const until = async (f: () => boolean) => { for (let i = 0; i < 100 && !f(); i++) await new Promise((r) => setTimeout(r, 30)); };
    await until(() => got.length >= 2);
    await new Promise((r) => setTimeout(r, 150));

    assert.deepEqual(got.map((g) => g.headers["x-ezp-event"]), ["run.waiting_approval", "run.finished"]);
    for (const g of got) {
      assert.ok(w.verify(g.body, a.secret, String(g.headers["x-ezp-signature"])), "signed with Ann's secret");
      assert.equal(JSON.parse(g.body).delivery, g.headers["x-ezp-delivery"]);
    }
    const fin = JSON.parse(got[1].body);
    assert.equal(fin.event, "run.finished");
    assert.equal(fin.run.status, "success");
    assert.equal(fin.run.id, "run-9");
    assert.ok(fin.run.finishedAt);
    assert.deepEqual(JSON.parse(got[0].body).run.waitingAt, { step: "Approve prod", kind: "approval" });
    const delivered = w.listDeliveries({ userId: ann }, a.webhook.id)!;
    assert.equal(delivered.length, 2);
    assert.ok(delivered.every((d) => d.state === "delivered" && d.attempts === 1 && d.status === 200));
    assert.equal(w.listDeliveries({ userId: ann }, only.webhook.id)!.length, 0, "it lists other pipelines only");
    assert.equal(w.listDeliveries({ userId: bob }, a.webhook.id), null, "not Bob's to read");

    // A receiver that fails is tried again, in 10 s; Send again sends it now, the same bytes.
    got.length = 0; answer = 503;
    db.prepare("INSERT INTO builds (id, target, status, version, started_at, build_number) VALUES ('run-10', 'ff-prod', 'failed', '1', ?, 10)").run(new Date().toISOString());
    emitRunEvent({ id: "run-10", status: "failed", prior: "running" });
    await until(() => got.length >= 1);
    await new Promise((r) => setTimeout(r, 100));
    const [d] = w.listDeliveries({ userId: ann }, a.webhook.id)!.filter((x) => x.runId === "run-10");
    assert.equal(d.state, "pending"); assert.equal(d.attempts, 1); assert.equal(d.status, 503);
    const wait = Date.parse(d.nextAt!) - Date.parse(d.lastAt!);
    assert.ok(wait > 9000 && wait < 11000, `next try in about 10 s (${wait} ms)`);
    answer = 200;
    const again = await w.redeliver({ userId: ann }, a.webhook.id, d.id);
    assert.equal(again?.state, "delivered");
    assert.equal(got.length, 2);
    assert.equal(got[1].body, got[0].body, "the same bytes");
    assert.equal(got[1].headers["x-ezp-attempt"], "1");

    // A test goes once, now.
    got.length = 0;
    const ping = await w.sendTest({ userId: ann }, a.webhook.id);
    assert.equal(ping?.event, "ping"); assert.equal(ping?.state, "delivered");
    assert.equal(got[0].headers["x-ezp-event"], "ping");

    // An approval a watch passes by itself is not waiting; a gate a person answers still is.
    got.length = 0;
    db.prepare("INSERT INTO builds (id, target, status, version, started_at, build_number, step_timings, auto_approve) VALUES ('run-auto', 'ff-prod', 'paused', '1', ?, 13, ?, 1)")
      .run(new Date().toISOString(), JSON.stringify({ "Approve prod": { status: "pending" } }));
    assert.equal(await w.onRun({ id: "run-auto", status: "paused", prior: "running" }), 0);

    // Turned off: it hears nothing.
    w.updateWebhook({ userId: ann }, a.webhook.id, { enabled: false });
    got.length = 0;
    db.prepare("INSERT INTO builds (id, target, status, version, started_at, build_number) VALUES ('run-11', 'ff-prod', 'success', '1', ?, 11)").run(new Date().toISOString());
    assert.equal(await w.onRun({ id: "run-11", status: "success", prior: "running" }), 0);

    // A new secret: returned once, and the old one no longer verifies.
    const re = w.updateWebhook({ userId: ann }, a.webhook.id, { newSecret: true, enabled: true })!;
    assert.ok(re.secret && re.secret !== a.secret);

    // One a token made goes with the token; and a token that may not see runs silences it.
    const { token: _t, row: tok } = createToken(ann, "Mothership", { level: "run" }, null);
    const made = w.createWebhook({ userId: ann, tokenId: tok.id }, { url: `${base}/mothership`, events: ["run.finished"] });
    assert.equal(made.webhook.madeBy?.name, "Mothership");
    // A token reaches only the webhooks it made; signed in, Ann reaches all of hers.
    const asToken = { userId: ann, tokenId: tok.id };
    assert.deepEqual(w.listWebhooks(asToken).map((h) => h.id), [made.webhook.id]);
    assert.equal(w.updateWebhook(asToken, a.webhook.id, { enabled: false }), null);
    assert.equal(w.deleteWebhook(asToken, a.webhook.id), false);
    assert.equal(w.listDeliveries(asToken, a.webhook.id), null);
    assert.ok(w.listWebhooks({ userId: ann }).length >= 3);
    db.prepare("UPDATE api_tokens SET scopes = ? WHERE id = ?").run(JSON.stringify({ pipelines: 1 }), tok.id);
    db.prepare("INSERT INTO builds (id, target, status, version, started_at, build_number) VALUES ('run-12', 'ff-prod', 'success', '1', ?, 12)").run(new Date().toISOString());
    got.length = 0;
    await w.onRun({ id: "run-12", status: "success", prior: "running" });
    await new Promise((r) => setTimeout(r, 150));
    assert.ok(!got.some((g) => g.url === "/mothership"), "nothing to the token's webhook");
    assert.ok(got.some((g) => g.url === "/ann"), "Ann's own still hears");
    assert.equal(w.listDeliveries({ userId: ann }, made.webhook.id)!.length, 0);
    db.prepare("DELETE FROM api_tokens WHERE id = ?").run(tok.id);
    assert.ok(!w.listWebhooks({ userId: ann }).some((h) => h.id === made.webhook.id), "revoking the token deleted it");

    // Checked on the way in.
    assert.throws(() => w.createWebhook({ userId: ann }, { url: "http://169.254.169.254/", events: ["run.finished"] }), /refused/);
    assert.throws(() => w.createWebhook({ userId: ann }, { url: `${base}/x`, events: ["run.exploded"] }), /not an event/);
    assert.throws(() => w.createWebhook({ userId: ann }, { url: `${base}/x`, events: ["run.finished"], pipelines: [] }), /at least one pipeline/);
  } finally {
    stop();
  }
});
