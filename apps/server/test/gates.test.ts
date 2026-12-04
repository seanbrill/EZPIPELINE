// Gates and the switch (2.2.0, f188/f189): what each asks, what an answer must be, which path a
// switch takes, and what the validator says about them.
import { test } from "node:test";
import assert from "node:assert/strict";
import { answerEnv, answersOf, choiceOptions, confirmPhrase, deadCases, fill, gateInfo, phraseMatches, pickPath, stepId } from "../src/services/gates.js";
import { validateSteps, hasStepLoop, checkPipelineYaml } from "../src/services/substeps.js";
import { fieldWarnings } from "../src/services/pipelineFile.js";
import { parseDocument } from "yaml";

const choice = { name: "Final acknowledgement", type: "choice", question: "Sure?", options: ["Drop and rebuild", "Drop only", { label: "Abort", stop: true }] };
const sw = { name: "Which way", type: "switch", value: "${{ steps.final-acknowledgement.answer }}", cases: { "Drop and rebuild": [{ name: "Drop", run: "echo drop" }, { name: "Rebuild", run: "echo rebuild" }], "Drop only": [{ name: "Drop", run: "echo drop" }] } };

test("a choice: its options, the one that stops, and its id from its name", () => {
  assert.deepEqual(choiceOptions(choice), [{ label: "Drop and rebuild", stop: false }, { label: "Drop only", stop: false }, { label: "Abort", stop: true }]);
  assert.equal(stepId(choice), "final-acknowledgement");
  assert.equal(stepId({ name: "x", id: "ack" }), "ack");
  assert.deepEqual(gateInfo(choice, "P"), { id: "final-acknowledgement", question: "Sure?", options: choiceOptions(choice) });
});

test("a confirmation: the phrase, else the pipeline's name; capitals and spaces at the ends do not count", () => {
  assert.equal(confirmPhrase({ type: "confirm" }, "Reset staging "), "Reset staging");
  assert.equal(confirmPhrase({ type: "confirm", phrase: "reset staging" }, "P"), "reset staging");
  assert.equal(phraseMatches("  Reset Staging ", "reset staging"), true);
  assert.equal(phraseMatches("reset  staging", "reset staging"), true);
  assert.equal(phraseMatches("reset stag", "reset staging"), false);
  assert.equal(phraseMatches("", ""), false);
  assert.equal(phraseMatches(undefined, "x"), false);
});

test("a switch takes the case its value equals, else otherwise", () => {
  const answers = answersOf([{ id: "final-acknowledgement", answer: "Drop only" }, { id: 3 } as any]);
  const value = fill(sw.value, answers, {});
  assert.equal(value, "Drop only");
  const p = pickPath(sw, value);
  assert.equal(p.taken, "Drop only");
  assert.equal(p.steps?.length, 1);
  assert.deepEqual(pickPath(sw, "nothing like it"), { taken: "otherwise", stop: true });
  assert.deepEqual(pickPath({ ...sw, otherwise: "continue" }, "x"), { taken: "otherwise", steps: [] });
  assert.equal(pickPath({ ...sw, otherwise: [{ name: "o", run: "echo" }] }, "x").steps?.length, 1);
  assert.equal(fill("${{ TARGET }}-${{ steps.nope.answer }}-${{ 1+1 }}", {}, { TARGET: "prod" }), "prod--");
});

test("answers become variables for the steps after them", () => {
  assert.deepEqual(answerEnv({ "final-acknowledgement": "Drop only", "---": "x" }), { EZP_ANSWER_FINAL_ACKNOWLEDGEMENT: "Drop only" });
});

test("the validator: gates and switches at the top only, with what they need", () => {
  assert.deepEqual(validateSteps([{ name: "Verify", type: "mfa" }, { name: "Key", type: "passkey" }, { name: "Type", type: "confirm", phrase: "go" }, choice, sw]), []);
  const bad = validateSteps([
    { name: "A", type: "choice", options: ["only one"] },
    { name: "B", type: "switch", cases: { x: "not a list" } },
    { name: "C", type: "confirm", run: "echo" },
    { name: "D", steps: [{ name: "inner gate", type: "mfa" }] },
    { name: "E", type: "choice", options: [{ label: "a", stop: true }, { label: "b", stop: true }] },
  ]);
  assert.ok(bad.some((p) => /A.*at least two options/.test(p)), bad.join("\n"));
  assert.ok(bad.some((p) => /B.*needs a value/.test(p)));
  assert.ok(bad.some((p) => /path for "x" must be a list/.test(p)));
  assert.ok(bad.some((p) => /C.*runs no command/.test(p)));
  assert.ok(bad.some((p) => /inner gate.*only be at the top level/.test(p)));
  assert.ok(bad.some((p) => /every option stops/.test(p)));
  // A path's steps are checked like substeps, at any depth.
  const inPath = validateSteps([{ ...sw, cases: { "Drop only": [{ name: "no command" }] } }, choice]);
  assert.ok(inPath.some((p) => p.startsWith('steps[0].cases["Drop only"][0]') && /needs run or steps/.test(p)), inPath.join("\n"));
});

test("a path no option of its choice can take is said so", () => {
  const steps = [choice, { ...sw, cases: { ...sw.cases, "Drop it all": [{ name: "x", run: "echo" }] } }];
  assert.deepEqual(deadCases(steps), [{ at: 1, when: "Drop it all", choice: "final-acknowledgement" }]);
  assert.ok(validateSteps(steps).some((p) => /"Drop it all" is not one of final-acknowledgement's options/.test(p)));
});

test("an alias loop through a switch's path is found", () => {
  const s: any = { name: "S", type: "switch", value: "x", cases: {} };
  s.cases.x = [s];
  assert.equal(hasStepLoop([s]), true);
});

test("the editor's check: a problem in a path is on its line, and gate fields do nothing wrong", () => {
  const yaml = [
    "id: p", "appName: P", "steps:",
    "  - name: Which way", "    type: switch", "    value: x", "    cases:", "      Drop only:", "        - name: no command", "          colour: red",
  ].join("\n");
  const out = checkPipelineYaml(yaml, parseDocument);
  const err = out.find((p) => /needs run or steps/.test(p.message));
  assert.equal(err?.line, 9);
  const warn = out.find((p) => p.severity === "warning");
  assert.deepEqual(warn?.path, ["steps", 0, "cases", "Drop only", 0, "colour"]);
  assert.deepEqual(fieldWarnings({ steps: [choice, sw, { name: "c", type: "confirm", phrase: "x", id: "c1" }] }), []);
});
