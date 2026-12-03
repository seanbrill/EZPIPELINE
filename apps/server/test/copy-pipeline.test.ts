// Copying a pipeline: the copy is a pipeline of its own (its own id, its own
// name) and carries none of its source's runs.
import { test, describe, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "fs";
import os from "os";
import path from "path";
import { parse } from "yaml";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "ezp-copy-"));
process.env.EZP_DATA_DIR = tmp;
const root = path.join(tmp, "pipelines");
let ConfigController: typeof import("../src/controllers/ConfigController.js").ConfigController;

const write = (rel: string, content = "") => {
  const f = path.join(root, rel);
  fs.mkdirSync(path.dirname(f), { recursive: true });
  fs.writeFileSync(f, content);
};

before(async () => {
  ({ ConfigController } = await import("../src/controllers/ConfigController.js"));
  // A bundle whose file is not called pipeline.yaml, with a run's leftovers in it.
  write("Demo/.pipeline");
  write("Demo/demo-pipeline.yaml", 'id: "demo-001"\nappName: "Demo"\nversion: "1.0.0"\nsteps:\n  - name: A\n    run: echo a\n');
  write("Demo/.env", "KEY=value\n");
  write("Demo/resources/notes.txt", "kept");
  write("Demo/workspace/big.bin", "x");
  write("Demo/build-history/run-1/log.txt", "old run");
  // A loose file in a group holding another pipeline.
  write("Team/one.yaml", 'id: "one"\nappName: "One"\nsteps:\n  - name: A\n    run: echo a\n');
  write("Team/two.yaml", 'id: "two"\nappName: "Two"\nsteps:\n  - name: B\n    run: echo b\n');
});
after(() => fs.rmSync(tmp, { recursive: true, force: true }));

describe("copyPipeline", () => {
  test("a bundle: new id and name in its own file, whatever it is called, and no run state", () => {
    const id = ConfigController.getInstance().copyPipeline("Demo/demo-pipeline.yaml", "Copies", "Demo two", "admin");
    const dir = path.join(root, "Copies", "Demo two");
    const doc = parse(fs.readFileSync(path.join(dir, "demo-pipeline.yaml"), "utf-8"));
    assert.equal(doc.id, id);
    assert.notEqual(id, "demo-001");
    assert.equal(doc.appName, "Demo two");
    assert.ok(fs.existsSync(path.join(dir, ".pipeline")));
    assert.equal(fs.readFileSync(path.join(dir, ".env"), "utf-8"), "KEY=value\n");
    assert.ok(fs.existsSync(path.join(dir, "resources", "notes.txt")));
    assert.ok(!fs.existsSync(path.join(dir, "workspace")), "a run's workspace is not copied");
    assert.ok(!fs.existsSync(path.join(dir, "build-history")), "a run's history is not copied");
  });

  test("the edit has the last word on the file", () => {
    ConfigController.getInstance().copyPipeline(path.join(root, "Demo/demo-pipeline.yaml"), "", "Demo prod", "admin", (c) => c.replace(/^(version:.*)$/m, "$1\nenvironment: prod"));
    assert.equal(parse(fs.readFileSync(path.join(root, "Demo prod", "demo-pipeline.yaml"), "utf-8")).environment, "prod");
  });

  test("a loose file is copied alone, into a bundle of its own, never its group", () => {
    const id = ConfigController.getInstance().copyPipeline("Team/one.yaml", "Team", "One again", "admin");
    const dir = path.join(root, "Team", "One again");
    const doc = parse(fs.readFileSync(path.join(dir, "pipeline.yaml"), "utf-8"));
    assert.equal(doc.id, id);
    assert.equal(doc.appName, "One again");
    assert.ok(!fs.existsSync(path.join(dir, "two.yaml")), "the other pipeline in the group stays where it was");
  });

  test("an existing name, or a path outside, is refused", () => {
    assert.throws(() => ConfigController.getInstance().copyPipeline("Demo/demo-pipeline.yaml", "Copies", "Demo two", "admin"), /already exists/);
    assert.throws(() => ConfigController.getInstance().copyPipeline("../outside.yaml", "", "X", "admin"), /not found/);
  });
});
