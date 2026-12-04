// First-run setup: names that cannot become paths, and templates that are real pipelines.
import { test, describe } from "node:test";
import assert from "node:assert/strict";
import { parseDocument, parse } from "yaml";
import { fitName, safeEnvironment, safeName, TEMPLATES, withEnvironment } from "../src/services/setup.js";
import { checkPipelineYaml } from "../src/services/substeps.js";

describe("safeName", () => {
  test("plain names pass, trimmed", () => {
    assert.equal(safeName("  4 Seasons Wharton release "), "4 Seasons Wharton release");
    assert.equal(safeName("api_v2.1-beta"), "api_v2.1-beta");
  });
  test("folder names people make by hand pass (an export of them must import)", () => {
    for (const ok of ["FileFreak deploy (dev)", "FileFreak provision (dev)", "Site [old]", "R&D", "a+b, c", "Café @home #2", "日本語"]) assert.equal(safeName(ok), ok);
  });
  test("anything that could be a path, or YAML, or shell, is refused", () => {
    for (const bad of ["", "../x", "a/b", "..", ".hidden", "a\\b", "x\ny", "a..b", "name: evil", "x".repeat(101), "a$b", "a`b`", "it's", 'say "hi"', "a*", "a?", "a|b", "a<b>", "(dev)", "end."]) {
      assert.throws(() => safeName(bad), (e: any) => e.status === 400, JSON.stringify(bad));
    }
  });
  test("fitName turns any name into one safeName takes", () => {
    for (const raw of ["../x", "a/b", ".hidden", "a$b", "(dev) site", "end.", "", "***", "x".repeat(300), "it's mine"]) {
      const n = fitName(raw);
      assert.equal(safeName(n), n, `${JSON.stringify(raw)} → ${JSON.stringify(n)}`);
    }
    assert.equal(fitName("FileFreak deploy (dev)"), "FileFreak deploy (dev)");
  });
});

describe("templates", () => {
  for (const t of TEMPLATES) {
    test(`${t.id} is a valid pipeline that keeps its id and name`, () => {
      const src = t.yaml({ id: "abc-123", name: 'Quote " and: colon', author: "admin" });
      assert.deepEqual(checkPipelineYaml(src, parseDocument), []);
      const doc = parse(src);
      assert.equal(doc.id, "abc-123");
      assert.equal(doc.appName, 'Quote " and: colon');
      assert.ok(Array.isArray(doc.steps) && doc.steps.length > 0);
    });
  }
  test("the terraform template has its approval gate", () => {
    const src = TEMPLATES.find((t) => t.id === "terraform")!.yaml({ id: "x", name: "tf", author: "a" });
    assert.ok(parse(src).steps.some((s: any) => s.type === "approval"));
  });
});

describe("environment", () => {
  test("a template written with an environment carries it, and stays valid", () => {
    for (const t of TEMPLATES) {
      const src = t.yaml({ id: "e", name: "n", author: "a", environment: "staging" });
      assert.deepEqual(checkPipelineYaml(src, parseDocument), []);
      assert.equal(parse(src).environment, "staging");
    }
    assert.equal(parse(TEMPLATES[0].yaml({ id: "e", name: "n", author: "a" })).environment, undefined);
  });
  test("one short word, or nothing", () => {
    assert.equal(safeEnvironment(" prod "), "prod");
    assert.equal(safeEnvironment(""), undefined);
    assert.equal(safeEnvironment(undefined), undefined);
    for (const bad of ["a b", "x: y", "-x", "a\nb", "x".repeat(31)]) assert.throws(() => safeEnvironment(bad), (e: any) => e.status === 400, JSON.stringify(bad));
  });
  test("a copy's environment line is replaced, or added under version", () => {
    assert.equal(withEnvironment('appName: a\nversion: "1"\nenvironment: dev\nsteps: []\n', "prod"), 'appName: a\nversion: "1"\nenvironment: prod\nsteps: []\n');
    assert.equal(withEnvironment('appName: a\nversion: "1"\nsteps: []\n', "qa"), 'appName: a\nversion: "1"\nenvironment: qa\nsteps: []\n');
    assert.equal(withEnvironment("steps: []\n", "qa"), "environment: qa\nsteps: []\n");
    assert.equal(withEnvironment('appName: a\nenvironment: prod\nsteps: []\n'), "appName: a\nsteps: []\n");
  });
});
