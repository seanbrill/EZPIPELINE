// EZPipeline's own release pipeline (ci/ezpipeline/ezpipeline-release.yaml): it parses as a
// pipeline, and the keys it holds are kept from the steps that run packages from npm.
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
  // The installers come from the Mac's GitHub release, fetched with no key in reach.
  const publish = step("Publish the installers").replace(/\\\n\s*/g, "");
  const fetchLine = publish.split("\n").find((l) => l.includes("fetch-installers.mjs"))!;
  assert.match(fetchLine, /env -u FILEFREAK_KEY -u FILEFREAK_SITE_KEY -u FILEFREAK_IMAGE_KEY /);
});

test("the pipeline's host builds no installers: they come from a Mac", () => {
  // A Linux host cannot make the Mac app, nor the Windows installer without Wine (2.2.0's release).
  const publish = step("Publish the installers");
  assert.doesNotMatch(publish, /dist\.mjs/);
  assert.match(publish, /fetch-installers\.mjs --repo "\$EZP_REPO_URL"/);
  assert.match(publish, /publish-release\.mjs "\$installers"/);
  assert.match(publish, /release-check\.mjs --strict "\$installers"/);
});

// Its Mac half (ci/ezpipeline/ezpipeline-release-mac.yaml, 2.4.0, f201): run on a Mac by the
// desktop app, it builds the installers the release pipeline waits for.
const mac = readFileSync(new URL("../../../ci/ezpipeline/ezpipeline-release-mac.yaml", import.meta.url), "utf8");
const macSteps = (parse(mac) as { id: string; steps: { name: string; run: string }[] });

test("the Mac half is a valid pipeline, with an id of its own", () => {
  const problems = checkPipelineYaml(mac, parseDocument).filter((p) => p.severity !== "warning");
  assert.deepEqual(problems, []);
  assert.notEqual(macSteps.id, (parse(src) as { id: string }).id);
});

test("the Mac half builds only a version nobody has built: published, or on GitHub with its sums", () => {
  const build = macSteps.steps.find((s) => s.name === "Build the installers")!.run;
  const at = (re: RegExp) => build.search(re);
  assert.ok(at(/release-check\.mjs --exists/) >= 0 && at(/release-check\.mjs --exists/) < at(/npm run release/));
  assert.ok(at(/SHA256SUMS\.txt/) >= 0 && at(/SHA256SUMS\.txt/) < at(/npm run release/));
  const unset = build.split("\n").find((l) => l.trim().startsWith("unset "))!;
  for (const k of KEYS) assert.ok(unset.includes(k), `unsets ${k}`);
  assert.ok(build.indexOf(unset) < at(/npm run release/));
});

test("the Mac half refuses to run anywhere but a Mac", () => {
  assert.match(macSteps.steps[0].run, /uname -s\)" = Darwin \]/);
});
