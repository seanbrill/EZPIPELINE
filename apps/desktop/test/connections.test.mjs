// Connections (2.1.0, f185): what desktop.json says, 2.0's shape included, and the changes to it.
import { test } from "node:test";
import assert from "node:assert/strict";
import { hostOf, labelOf, launchTarget, normalize, toConfig, withoutServer, withServer } from "../electron/connections.mjs";

const A = "https://pipelines.acme.dev";
const B = "https://ci.notch.fm";

test("2.0's desktop.json reads as one connection", () => {
  assert.deepEqual(normalize({}), { local: false, servers: [], order: [], current: null, launch: "last", keepLocal: true });
  const local = normalize({ mode: "local", started: true });
  assert.equal(local.local, true);
  assert.equal(local.current, "local");
  assert.deepEqual(local.order, ["local"]);
  const remote = normalize({ mode: "remote", url: A });
  assert.equal(remote.local, false);
  assert.deepEqual(remote.servers, [{ url: A }]);
  assert.equal(remote.current, A);
  // Set up on this computer before (a runtime), now showing a server: both are there.
  const both = normalize({ mode: "remote", url: A, runtime: "native" });
  assert.equal(both.local, true);
  assert.deepEqual(both.order, ["local", A]);
});

test("the order keeps what was chosen, adds what is new, drops what is gone", () => {
  const c = normalize({ local: true, servers: [{ url: A }, { url: B }], order: [B, "https://gone.example", "local"] });
  assert.deepEqual(c.order, [B, "local", A]);
  // A current that is no longer there is none.
  assert.equal(normalize({ local: false, servers: [{ url: A }], current: "local" }).current, null);
  assert.equal(normalize({ local: true, servers: [], current: B }).current, null);
  // Entries without a URL are not connections.
  assert.deepEqual(normalize({ servers: [{ url: A }, null, { label: "x" }] }).servers, [{ url: A }]);
  assert.equal(normalize({ keepLocal: false }).keepLocal, false);
});

test("what opens at launch: the one chosen, else the last shown, else the first", () => {
  const c = normalize({ local: true, servers: [{ url: A }, { url: B }], current: A });
  assert.equal(launchTarget(c), A);
  assert.equal(launchTarget({ ...c, launch: B }), B);
  assert.equal(launchTarget({ ...c, launch: "local" }), "local");
  // Chosen, then removed: the last shown.
  assert.equal(launchTarget({ ...c, launch: "https://gone.example" }), A);
  assert.equal(launchTarget({ ...c, current: null }), "local");
  assert.equal(launchTarget(normalize({})), null);
});

test("names: this computer, a name given here, the server's own, else its host", () => {
  const c = normalize({ local: true, servers: [{ url: A, label: "Acme" }, { url: B, name: "Notch CI" }, { url: "http://10.0.0.4:5000" }] });
  assert.equal(labelOf(c, "local"), "This computer");
  assert.equal(labelOf(c, A), "Acme");
  assert.equal(labelOf(c, B), "Notch CI");
  assert.equal(labelOf(c, "http://10.0.0.4:5000"), "10.0.0.4:5000");
  assert.equal(hostOf(A), "pipelines.acme.dev");
  assert.equal(hostOf("not a url"), "not a url");
});

test("written back, with 2.0's mode and url kept in step", () => {
  const c = normalize({ local: true, servers: [{ url: A }], current: A });
  const out = toConfig(c);
  assert.equal(out.mode, "remote");
  assert.equal(out.url, A);
  assert.deepEqual(out.servers, [{ url: A }]);
  assert.equal(toConfig({ ...c, current: "local" }).mode, "local");
  assert.equal(toConfig({ ...c, current: "local" }).url, null);
  assert.equal(toConfig({ ...c, current: null }).mode, null);
  // What it writes reads back the same.
  assert.deepEqual(normalize(out), c);
});

test("adding a server, or refreshing one there; removing one", () => {
  let c = normalize({ local: true, current: "local" });
  c = withServer(c, { url: A, name: "Acme", version: "2.1.0" });
  assert.deepEqual(c.order, ["local", A]);
  c = withServer(c, { url: A, version: "2.1.1" });
  assert.equal(c.servers.length, 1);
  assert.deepEqual(c.servers[0], { url: A, name: "Acme", version: "2.1.1" });
  c = { ...withServer(c, { url: B }), current: B, launch: B };
  const gone = withoutServer(c, B);
  assert.deepEqual(gone.order, ["local", A]);
  assert.equal(gone.current, "local");     // what was shown goes: the first there is
  assert.equal(gone.launch, "last");       // chosen for launch, and gone: the last shown again
  assert.equal(withoutServer(c, A).current, B);
  assert.equal(withoutServer(normalize({ servers: [{ url: A }], current: A }), A).current, null);
});
