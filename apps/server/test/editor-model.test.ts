// The Steps editor's model (2.2.0, f188): every change by path, so substeps and a switch's
// paths edit at any depth, and the file keeps its comments.
import { test } from "node:test";
import assert from "node:assert/strict";
import { parse as yaml } from "yaml";
import {
  addPath, addSubstep, countChanges, duplicateStepAt, flatten, insertStep, moveStepTo, parse, removePath, removeStepAt,
  renamePath, setConfirmation, setField, setOtherwise, setRootSub,
} from "../../client/src/components/pipeline/editor/model.js";

const FILE = `# Resets staging.
appName: Reset staging
steps:
  - name: Snapshot
    steps:
      - name: Find it
        run: echo find
      - name: Copy it
        steps:
          - name: Upload
            run: echo up
  - name: Final
    type: choice
    id: final
    options: ["Drop and rebuild", "Drop only", { label: Abort, stop: true }]
  - name: Which way
    type: switch
    value: \${{ steps.final.answer }}
    cases:
      Drop and rebuild:
        - name: Drop
          run: echo drop
      Drop only:
        - name: Drop
          run: echo drop
  - name: Build
    run: echo build # the build
`;

const js = (t: string | null) => yaml(t!) as any;

test("reads every step with its path and label, at any depth", () => {
  const p = parse(FILE);
  assert.equal(p.ok, true);
  const labels = flatten(p.steps).map((s) => `${s.label} ${s.name}`);
  assert.deepEqual(labels, ["1 Snapshot", "1.1 Find it", "1.2 Copy it", "1.2.1 Upload", "2 Final", "3 Which way", "3.a1 Drop", "3.b1 Drop", "4 Build"]);
  const sw = p.steps[2];
  assert.deepEqual(sw.paths!.map((x) => x.when), ["Drop and rebuild", "Drop only"]);
  assert.deepEqual(sw.paths![1].steps[0].path, ["steps", 2, "cases", "Drop only", 0]);
  assert.equal(sw.otherwise, "stop");
  assert.deepEqual(p.steps[1].options, [{ label: "Drop and rebuild", stop: false }, { label: "Drop only", stop: false }, { label: "Abort", stop: true }]);
});

test("a field set deep down, and the comment kept", () => {
  const next = setField(FILE, ["steps", 0, "steps", 1, "steps", 0], "run", "echo upload");
  assert.equal(js(next).steps[0].steps[1].steps[0].run, "echo upload");
  assert.match(next!, /# Resets staging\./);
  assert.match(next!, /# the build/);
  const inPath = setField(FILE, ["steps", 2, "cases", "Drop only", 0], "name", "Drop it");
  assert.equal(js(inPath).steps[2].cases["Drop only"][0].name, "Drop it");
});

test("a substep into a step with a command keeps the command as its first substep", () => {
  const next = addSubstep(FILE, ["steps", 3], { name: "Test", run: "echo test" });
  const b = js(next).steps[3];
  assert.equal(b.run, undefined);
  assert.deepEqual(b.steps, [{ name: "Build", run: "echo build" }, { name: "Test", run: "echo test" }]);
  assert.equal(parse(next!).steps[3].children, 2);
});

test("moving: within a list, into another, out of one; never into itself", () => {
  // Build to the top.
  assert.deepEqual(js(moveStepTo(FILE, ["steps", 3], ["steps"], 0)).steps.map((s: any) => s.name), ["Build", "Snapshot", "Final", "Which way"]);
  // Down one in its own list: before the item two places on.
  assert.deepEqual(js(moveStepTo(FILE, ["steps", 0], ["steps"], 2)).steps.map((s: any) => s.name), ["Final", "Snapshot", "Which way", "Build"]);
  // Build into Snapshot's substeps, at the end.
  const nested = js(moveStepTo(FILE, ["steps", 3], ["steps", 0, "steps"], 2));
  assert.deepEqual(nested.steps[0].steps.map((s: any) => s.name), ["Find it", "Copy it", "Build"]);
  assert.equal(nested.steps.length, 3);
  // A substep out to the top; its list emptied goes rather than reading as "no command".
  const out = js(moveStepTo(FILE, ["steps", 0, "steps", 1, "steps", 0], ["steps"], 4));
  assert.equal(out.steps[0].steps[1].steps, undefined);
  assert.equal(out.steps[4].name, "Upload");
  // Into a list inside a later step of the same list: that step's place shifts by one.
  const shifted = js(moveStepTo(FILE, ["steps", 1], ["steps", 2, "cases", "Drop only"], 0));
  assert.deepEqual(shifted.steps[1].cases["Drop only"].map((s: any) => s.name), ["Final", "Drop"]);
  // Into its own substeps: refused.
  assert.equal(moveStepTo(FILE, ["steps", 0], ["steps", 0, "steps"], 0), null);
});

test("remove and duplicate, at depth", () => {
  const gone = js(removeStepAt(FILE, ["steps", 0, "steps", 1, "steps", 0]));
  assert.equal(gone.steps[0].steps[1].steps, undefined);
  const two = js(duplicateStepAt(FILE, ["steps", 1]));
  assert.equal(two.steps[2].name, "Final (copy)");
  assert.equal(two.steps[2].id, "final-copy", "a copied choice answers under its own id");
});

test("a switch's paths: add, rename in place, remove, and otherwise", () => {
  const sw = ["steps", 2];
  const added = addPath(FILE, sw, "Rebuild only", [{ name: "Rebuild", run: "echo r" }]);
  assert.deepEqual(Object.keys(js(added).steps[2].cases), ["Drop and rebuild", "Drop only", "Rebuild only"]);
  const renamed = renamePath(FILE, sw, "Drop and rebuild", "Both");
  assert.deepEqual(Object.keys(js(renamed).steps[2].cases), ["Both", "Drop only"], "keeps its place");
  assert.equal(js(renamed).steps[2].cases.Both[0].name, "Drop");
  assert.deepEqual(Object.keys(js(removePath(FILE, sw, "Drop only")).steps[2].cases), ["Drop and rebuild"]);
  assert.equal(js(setOtherwise(FILE, sw, "continue")).steps[2].otherwise, "continue");
  const own = js(setOtherwise(FILE, sw, "steps")).steps[2].otherwise;
  assert.ok(Array.isArray(own) && own.length === 1);
  assert.equal(js(setOtherwise(setOtherwise(FILE, sw, "continue")!, sw, "stop")).steps[2].otherwise, undefined);
  const inPath = insertStep(FILE, [...sw, "cases", "Drop only"], { name: "Tell", run: "echo t" });
  assert.deepEqual(js(inPath).steps[2].cases["Drop only"].map((s: any) => s.name), ["Drop", "Tell"]);
});

test("settings: repository and safety written as maps, taken out when emptied", () => {
  const r = setRootSub(FILE, "repository", "url", "git@github.com:acme/infra.git");
  assert.deepEqual(js(r).repository, { url: "git@github.com:acme/infra.git" });
  const b = setRootSub(r!, "repository", "branch", "main");
  assert.deepEqual(parse(b!).settings.repository, { url: "git@github.com:acme/infra.git", branch: "main" });
  assert.equal(js(setRootSub(r!, "repository", "url", "")).repository, undefined);
  // A bare address becomes a map once it has a branch.
  assert.deepEqual(js(setRootSub("appName: X\nrepository: git@x:y.git\n", "repository", "branch", "dev")).repository, { url: "git@x:y.git", branch: "dev" });
  const s = setRootSub(FILE, "safety", "verify", ["authenticator", "passkey"]);
  assert.deepEqual(parse(s!).settings.safety, { startedBy: false, verify: ["authenticator", "passkey"], typeToConfirm: "" });
  assert.equal(js(setRootSub(s!, "safety", "verify", [])).safety, undefined);
});

test("a change deep in a step counts as one change", () => {
  assert.equal(countChanges(FILE, FILE), 0);
  assert.equal(countChanges(FILE, setField(FILE, ["steps", 0, "steps", 1, "steps", 0], "run", "echo x")!), 1);
  assert.equal(countChanges(FILE, setField(FILE, ["steps", 2, "cases", "Drop only", 0], "run", "echo x")!), 1);
});

test("are you sure: its words sit under requireConfirmation, and go with it", () => {
  const base = "appName: Invoices\nrequireConfirmation: true\nsteps:\n  - name: Send\n    run: echo send\n";
  const said = setConfirmation(base, true, "Emails every customer their invoice.")!;
  assert.match(said, /requireConfirmation: true\nconfirmMessage: Emails every customer their invoice\.\nsteps:/, "right under it, not after the steps");
  assert.equal(parse(said).settings.confirmMessage, "Emails every customer their invoice.");
  const typing = setConfirmation(said, true, "Emails every customer ")!;
  assert.equal(yaml(typing).confirmMessage, "Emails every customer ", "a space being typed stays");
  assert.equal("confirmMessage" in yaml(setConfirmation(said, true, "  ")!), false, "emptied, it goes");
  const off = yaml(setConfirmation(said, false)!);
  assert.equal("requireConfirmation" in off || "confirmMessage" in off, false, "off: both go");
  const on = yaml(setConfirmation("appName: X\nsteps: []\n", true, "Wipes the cache.")!);
  assert.deepEqual([on.requireConfirmation, on.confirmMessage], [true, "Wipes the cache."]);
});
