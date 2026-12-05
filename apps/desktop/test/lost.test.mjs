// This computer's data, gone (f197): asked about at launch, never started empty without a word.
import { test } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { containerNames, localLost } from "../electron/engines.mjs";

const userData = "/Users/someone/Library/Application Support/EZPipeline";
const docker = { engine: "docker", label: "Docker", bin: "/usr/local/bin/docker", running: true };
const volume = containerNames(userData).data;
const there = (v) => async () => v;

test("a first launch is not a loss: nothing was started yet", async () => {
  assert.equal(await localLost({ config: {}, userData, engines: [docker], volumeThere: there(false), fileThere: () => false }), null);
});

test("in a container: the data volume is gone", async () => {
  const asked = [];
  const lost = await localLost({
    config: { started: "2026-11-25T02:17:58.907Z", runtime: "container", engine: "docker" }, userData, path: "/usr/bin", engines: [docker],
    volumeThere: async (bin, v, path) => { asked.push([bin, v, path]); return false; },
  });
  assert.deepEqual(lost, { runtime: "container", engine: "docker", label: "Docker", where: volume });
  assert.deepEqual(asked, [[docker.bin, volume, "/usr/bin"]]);
});

test("in a container: the volume is there, so it starts", async () => {
  assert.equal(await localLost({ config: { started: "x", runtime: "container", engine: "docker" }, userData, engines: [docker], volumeThere: there(true) }), null);
});

test("in a container: the engine cannot say, or is not running, so starting says what is wrong", async () => {
  const config = { started: "x", runtime: "container", engine: "docker" };
  assert.equal(await localLost({ config, userData, engines: [docker], volumeThere: there(null) }), null);
  assert.equal(await localLost({ config, userData, engines: [{ ...docker, running: false }], volumeThere: there(false) }), null);
  assert.equal(await localLost({ config, userData, engines: [], volumeThere: there(false) }), null);
});

test("natively: the database is gone from the data folder", async () => {
  const seen = [];
  const lost = await localLost({ config: { started: "x", runtime: "native" }, userData, fileThere: (f) => (seen.push(f), false) });
  assert.deepEqual(lost, { runtime: "native", where: join(userData, "data") });
  assert.deepEqual(seen, [join(userData, "data", "app.db")]);
  assert.equal(await localLost({ config: { started: "x" }, userData, fileThere: () => true }), null);
});
