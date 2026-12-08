// Action steps (2.4.5, f206). A `type: action` step is a tile with its button again, and with
// `auto: true` the run does it when it gets there. These are the rules the button and
// ⋯ › Actions share (whether it can be pressed, and why not), and the words a failed chain
// reports, to a press and to the run it stops.

import { test } from "node:test";
import assert from "node:assert/strict";
import { onDemand, pressState } from "../../client/src/helpers/anytime.js";
import { chainFailure } from "../src/services/ActionRunner.js";

type Step = Record<string, unknown> & { name: string; status: string };
const run = (n: number, steps: Step[], status = "success") => ({ id: `r${n}`, buildNumber: n, pipelineId: "p", status, steps } as any);
const act = (extra: Record<string, unknown> = {}): Step =>
  ({ name: "Promote", type: "action", status: "skipped", actions: [{ do: "notify", message: "hi" }], ...extra });

test("an action that waits for a press is not part of the run's progress; one that runs by itself is", () => {
  assert.equal(onDemand({ type: "action" }), true);
  assert.equal(onDemand({ type: "action", auto: true }), false);
  assert.equal(onDemand({ type: "approval" }), false);
  assert.equal(onDemand({}), false);
});

test("ready to press, saying what it does", () => {
  const r = run(1, [{ name: "Build", status: "success" }, act({ actions: [{ do: "merge-branch" }, { do: "run-pipeline" }] })]);
  assert.deepEqual(pressState(r, 1, []), { kind: "ready", why: null, does: "merge-branch, then run-pipeline" });
});

test("nothing to do is said, not a silent dead button", () => {
  const st = pressState(run(1, [act({ actions: [] })]), 0, []);
  assert.equal(st.kind, "empty");
  assert.match(st.why!, /nothing to do/);
});

test("requirePriorSteps: every step above it (not an action) succeeded", () => {
  const going = run(1, [{ name: "Build", status: "running" }, act({ requirePriorSteps: true })], "running");
  assert.equal(pressState(going, 1, []).kind, "waiting");
  assert.match(pressState(going, 1, []).why!, /Waits for “Build”/);
  const failed = run(1, [{ name: "Build", status: "failed" }, act({ requirePriorSteps: true })], "failed");
  assert.equal(pressState(failed, 1, []).kind, "blocked", "the run is over: never on this run");
  assert.match(pressState(failed, 1, []).why!, /on this run “Build” did not/);
  // A run that stopped before a step: that step is pending for good, so it "did not run", not "waits".
  const stopped = run(1, [{ name: "Deploy", status: "failed" }, { name: "Smoke", status: "pending" }, act({ requirePriorSteps: false }), act({ name: "Promote", requirePriorSteps: true })], "failed");
  assert.equal(pressState(stopped, 3, []).kind, "blocked");
  // Another action above it, waiting for its own press, does not hold this one back.
  const both = run(1, [{ name: "Build", status: "success" }, act({ name: "Tag" }), act({ requirePriorSteps: true })]);
  assert.equal(pressState(both, 2, []).kind, "ready");
  // Without the flag, a failed step above does not matter.
  assert.equal(pressState(run(1, [{ name: "Build", status: "failed" }, act()]), 1, []).kind, "ready");
});

test("requireLatestBuild: refused once there is a newer run", () => {
  const old = run(4, [act({ requireLatestBuild: true })]);
  assert.equal(pressState(old, 0, []).kind, "ready");
  const st = pressState(old, 0, [run(6, []), run(5, [])]);
  assert.equal(st.kind, "superseded");
  assert.match(st.why!, /#5/, "names the first newer run");
});

test("requireLatestBuildUntilStep: only once a newer run has reached that step", () => {
  const old = run(4, [act({ requireLatestBuild: true, requireLatestBuildUntilStep: "Build images" })]);
  const early = run(5, [{ name: "Checkout", status: "success" }, { name: "Build images", status: "pending" }]);
  assert.equal(pressState(old, 0, [early]).kind, "ready", "a new run that has only checked out changes nothing");
  const far = run(6, [{ name: "Checkout", status: "success" }, { name: "Build images", status: "running" }]);
  const st = pressState(old, 0, [early, far]);
  assert.equal(st.kind, "superseded");
  assert.match(st.why!, /#6, has reached “Build images”/);
});

test("a failed chain says what it did, then what failed", () => {
  assert.equal(chainFailure([
    { index: 0, action: "notify", ok: true, message: "hi" },
    { index: 1, action: "merge-branch", ok: false, message: "not a fast-forward" },
  ]), "notify, then merge-branch failed: not a fast-forward");
  assert.equal(chainFailure([{ index: 0, action: "", ok: false, message: 'unknown action "(none)"' }]), '(no do:) failed: unknown action "(none)"');
  assert.equal(chainFailure([{ index: 0, action: "notify", ok: true, message: "hi" }]), "", "nothing failed");
});
