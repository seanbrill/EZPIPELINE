// Running in a container and moving between that and natively (2.1.0, f183–f184), in plain Node.
import { test } from "node:test";
import assert from "node:assert/strict";
import { containerNames, containerPlan, findBin } from "../electron/engines.mjs";
import { moveSteps, sameInventory } from "../electron/move.mjs";

test("one container and its volumes per data folder; the image is the app's own version", () => {
  const a = containerNames("/Users/x/Library/Application Support/EZPipeline");
  const b = containerNames("/Users/x/Library/Application Support/EZPipeline Dev");
  assert.notEqual(a.name, b.name);
  assert.equal(a.data, `${a.name}-data`);
  const plan = containerPlan({ engine: "docker", bin: "/usr/local/bin/docker", socket: "/var/run/docker.sock", userData: "/u", version: "2.1.0", image: undefined });
  assert.equal(plan.image, process.env.EZP_IMAGE || "api.filefreak.io/ezpipeline/ezpipeline:2.1.0");
  const args = plan.runArgs(65260);
  // Only this computer reaches it, at the same port natively used.
  assert.ok(args.includes("127.0.0.1:65260:5000"));
  // Secrets go by name, never by value on the command line.
  for (const k of ["JWT_SECRET", "EZP_DESKTOP_TOKEN"]) assert.equal(args[args.indexOf(k) - 1], "-e");
  assert.ok(!args.some((x) => /=/.test(x) && /SECRET|TOKEN/.test(x)));
  assert.ok(args.includes(`${plan.data}:/app/apps/server/data`));
  assert.ok(args.includes("/var/run/docker.sock:/var/run/docker.sock"));
  // No socket (an engine that gave none): no socket mount.
  assert.ok(!containerPlan({ engine: "podman", bin: "p", socket: null, userData: "/u", version: "2.1.0" }).runArgs(1).some((x) => x.endsWith(":/var/run/docker.sock")));
});

test("a program found on the PATH given, or not at all", () => {
  assert.equal(findBin("node", process.env.PATH)?.endsWith("node"), true);
  assert.equal(findBin("no-such-engine-here", "/nowhere"), null);
});

test("the move's steps, as the wizard names them", () => {
  assert.deepEqual(moveSteps("container", true).map((s) => s.id), ["idle", "paused", "copied", "started", "checked", "opened", "resumed", "old"]);
  assert.equal(moveSteps("container", true).find((s) => s.id === "started").label, "Starting the container");
  assert.equal(moveSteps("native", false).find((s) => s.id === "old").label, "This copy is deleted");
  assert.ok(moveSteps("native", true).every((s) => s.state === "todo"));
});

test("a moved copy is checked against what this one held", () => {
  const before = { pipelines: 15, runs: 154, people: 1, tokens: 2, keys: 3, keysOpen: 3 };
  const ok = sameInventory(before, { ...before });
  assert.equal(ok.ok, true);
  assert.equal(ok.words, "15 pipelines, 154 runs, 1 person, keys open");
  const lost = sameInventory(before, { ...before, runs: 150 });
  assert.equal(lost.ok, false);
  assert.match(lost.off[0], /154 runs before, 150 now/);
  // The session key did not go along: the keys are there but do not open.
  const locked = sameInventory(before, { ...before, keysOpen: 0 });
  assert.equal(locked.ok, false);
  assert.match(locked.off.join(), /3 of 3 git keys no longer open/);
});
