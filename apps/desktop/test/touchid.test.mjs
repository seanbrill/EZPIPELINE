// Touch ID (electron/touchid.mjs): only the page the server on this computer serves may ask; the
// Mac asks the person; on a pass, the app vouches for the challenge with its own token.
import assert from "node:assert/strict";
import { test } from "node:test";
import { createTouchId } from "../electron/touchid.mjs";

const SERVER = { origin: "http://127.0.0.1:65000", token: "t".repeat(64), running: true };
const ID = "Zm9vYmFyYmF6cXV4MTIzNA";

function make(over = {}) {
  const calls = { prompts: [], posts: [] };
  const t = createTouchId({
    mac: true,
    server: () => SERVER,
    local: () => true,
    canPrompt: () => true,
    prompt: async (why) => { calls.prompts.push(why); },
    fetch: async (url, init) => { calls.posts.push({ url, init }); return { json: async () => ({ ok: true }) }; },
    ...over,
  });
  return { t, calls };
}

test("a pass vouches for the challenge, with the app's token, to the server on this computer", async () => {
  const { t, calls } = make();
  assert.deepEqual(await t.ask(`${SERVER.origin}/login`, "sign in as  Admin\n", ID), { ok: true });
  assert.deepEqual(calls.prompts, ["sign in as Admin"]);
  assert.equal(calls.posts.length, 1);
  assert.equal(calls.posts[0].url, `${SERVER.origin}/api/desktop/vouch`);
  assert.equal(calls.posts[0].init.headers["x-ezp-desktop-token"], SERVER.token);
  assert.deepEqual(JSON.parse(calls.posts[0].init.body), { challengeId: ID });
});

test("pages elsewhere, a server elsewhere, and other systems are refused before the Mac asks", async () => {
  for (const [url, over] of [
    ["https://ezp.example.com/login", {}],
    [`${SERVER.origin}.evil.test/login`, {}],
    ["file:///app/ui/first.html", {}],
    [`${SERVER.origin}/login`, { local: () => false }],
    [`${SERVER.origin}/login`, { mac: false }],
    [`${SERVER.origin}/login`, { server: () => ({ ...SERVER, running: false }) }],
  ]) {
    const { t, calls } = make(over);
    const r = await t.ask(url, "sign in", ID);
    assert.equal(r.ok, false, url);
    assert.equal(t.can(url), false, url);
    assert.equal(calls.prompts.length + calls.posts.length, 0, url);
  }
  assert.equal(make().t.can(`${SERVER.origin}/runs/1`), true);
});

test("no Touch ID, a bad challenge, a cancel, or a challenge that ran out: no pass", async () => {
  let r = await make({ canPrompt: () => { throw new Error("no"); } }).t.ask(`${SERVER.origin}/`, "x", ID);
  assert.match(r.message, /not set up/);
  const bad = make();
  for (const id of [undefined, "", "a/b", "x".repeat(200)]) assert.match((await bad.t.ask(`${SERVER.origin}/`, "x", id)).message, /not right/);
  assert.equal(bad.calls.prompts.length, 0);
  const cancelled = make({ prompt: async () => { throw new Error("cancelled"); } });
  r = await cancelled.t.ask(`${SERVER.origin}/`, "x", ID);
  assert.match(r.message, /cancelled/);
  assert.equal(cancelled.calls.posts.length, 0, "nothing vouched");
  r = await make({ fetch: async () => ({ json: async () => ({ ok: false }) }) }).t.ask(`${SERVER.origin}/`, "x", ID);
  assert.deepEqual(r, { ok: false, message: "That request ran out. Try again." });
  r = await make({ fetch: async () => { throw new Error("down"); } }).t.ask(`${SERVER.origin}/`, "", ID);
  assert.match(r.message, /Could not reach/);
});
