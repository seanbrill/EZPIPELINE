// EZPipeline's own release pipeline (ci/ezpipeline/ezpipeline-release.yaml): it parses as a
// pipeline, the keys it holds are kept from the steps that run packages from npm, and only a Mac
// builds the installers.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { parse, parseDocument } from "yaml";
import { checkPipelineYaml } from "../src/services/substeps.ts";

const src = readFileSync(new URL("../../../ci/ezpipeline/ezpipeline-release.yaml", import.meta.url), "utf8");
const steps = (parse(src) as { steps: { name: string; run: string }[] }).steps;
const step = (name: string) => steps.find((s) => s.name === name)!.run;
const KEYS = ["FILEFREAK_KEY", "FILEFREAK_SITE_KEY", "FILEFREAK_IMAGE_KEY"];

test("the release pipeline is a valid pipeline", () => {
  const problems = checkPipelineYaml(src, parseDocument).filter((p) => p.severity !== "warning");
  assert.deepEqual(problems, []);
});

test("no read key: the public folder is listed without one", () => {
  assert.doesNotMatch(src, /EZP_RELEASE_READ_KEY/);
});

test("the steps that run npm packages hold no key", () => {
  for (const name of ["Install and test", "Build the site"]) {
    const run = step(name);
    const unset = run.split("\n").find((l) => l.trim().startsWith("unset "));
    assert.ok(unset && run.indexOf(unset) < run.search(/^\s*npm (ci|run|test)/m), `${name} unsets the keys before npm`);
    for (const k of KEYS) assert.ok(unset.includes(k), `${name} unsets ${k}`);
  }
  // The installers are built (on a Mac) or fetched (anywhere else) with no key in reach.
  const publish = step("Publish the installers").replace(/\\\n\s*/g, "");
  for (const what of ["dist.mjs --all", "fetch-installers.mjs"]) {
    const line = publish.split("\n").find((l) => l.includes(what))!;
    assert.match(line, /env -u FILEFREAK_KEY -u FILEFREAK_SITE_KEY -u FILEFREAK_IMAGE_KEY /, what);
  }
});

test("only a Mac builds the installers: anywhere else they come from one", () => {
  // A Linux host cannot make the Mac app, nor the Windows installer without Wine (2.2.0's release).
  // Run on a Mac (Where it runs, 2.4.0), the pipeline builds them itself.
  const publish = step("Publish the installers");
  const mac = publish.indexOf('if [ "$(uname -s)" = Darwin ]; then');
  const other = publish.indexOf("else", mac);
  assert.ok(mac >= 0 && other > mac);
  const build = publish.indexOf("dist.mjs --all");
  assert.ok(build > mac && build < other, "dist.mjs only on a Mac");
  assert.ok(publish.indexOf("fetch-installers.mjs") > other, "fetched anywhere else");
  assert.match(publish, /fetch-installers\.mjs --repo "\$EZP_REPO_URL"/);
  assert.match(publish, /publish-release\.mjs "\$installers"/);
  assert.match(publish, /release-check\.mjs --strict "\$installers"/);
  // Only a version nobody has published is built.
  assert.ok(publish.indexOf("release-check.mjs --exists") < mac);
});
