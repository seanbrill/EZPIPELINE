// run_pipeline's `branch`: what a caller may ask for, what the steps get, and what the run records.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "fs";
import os from "os";
import path from "path";
import type { EZPIPELINEYAML } from "../src/controllers/EZPipelineController.js";
import { fieldWarnings, normalizePipeline, safetyOf } from "../src/services/pipelineFile.js";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "ezp-run-branch-"));
process.env.EZP_DATA_DIR = tmp;
const { whyBranchRefused, validBranch, needsPerson } = await import("../src/services/safety.js");
const { repoEnv } = await import("../src/controllers/EZPipelineController.js");

test("a requested branch is what the steps get, over the pipeline's own and a watch's", () => {
  const p = { repository: { url: "git@github.com:acme/web.git", branch: "main" } };
  assert.deepEqual(repoEnv(p, { requestedBranch: "mothership/tsk_1/x" }), { EZP_REPO_URL: p.repository.url, EZP_REPO_BRANCH: "mothership/tsk_1/x" });
  assert.deepEqual(repoEnv(p, { branch: "dev", requestedBranch: "feature" }), { EZP_REPO_URL: p.repository.url, EZP_REPO_BRANCH: "feature" });
});

test("without a branch nothing changes", () => {
  const p = { repository: { url: "u", branch: "main" } };
  assert.deepEqual(repoEnv(p, {}), { EZP_REPO_URL: "u", EZP_REPO_BRANCH: "main" });
  assert.deepEqual(repoEnv(p, { branch: "release/2" , repoUrl: "u" }), { EZP_REPO_URL: "u", EZP_REPO_BRANCH: "release/2" });
  assert.deepEqual(repoEnv({ repository: { url: "u" } }, {}), { EZP_REPO_URL: "u" });
});

test("a pipeline takes a branch unless its safety says refuse; a release pipeline refuses by default", () => {
  assert.equal(whyBranchRefused({ id: "a", appName: "Web check" }), null);
  assert.match(whyBranchRefused({ id: "a", appName: "Web check", safety: { branch: "refuse" } }) ?? "", /refuse/);
  assert.match(whyBranchRefused({ id: "a", appName: "EZPipeline release" }) ?? "", /release/);
  assert.match(whyBranchRefused({ id: "a", appName: "Deploy", environment: "prod" }) ?? "", /release/);
  assert.equal(whyBranchRefused({ id: "a", appName: "Deploy", environment: "qa" }), null);
  assert.equal(whyBranchRefused({ id: "a", appName: "EZPipeline release", safety: { branch: "allow" } }), null);
});

test("unset, a pipeline that can see a secret variable refuses a branch, at each layer it inherits from; allow overrides", async () => {
  const { PIPELINES_DIR } = await import("../src/config/index.js");
  const dataDir = path.dirname(PIPELINES_DIR);
  const write = (file: string, body: string) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, body); };
  const mk = (n: string) => {
    const filePath = path.join("Acme", "Web", n, "pipeline.yaml");
    write(path.join(PIPELINES_DIR, filePath), "");
    write(path.join(PIPELINES_DIR, "Acme", "Web", n, ".pipeline"), "");
    return { id: n, appName: n, group: path.join("Acme", "Web"), filePath };
  };
  const plain = mk("plain");
  write(path.join(dataDir, ".env.global"), "REGION=eu\n");
  write(path.join(PIPELINES_DIR, "Acme", ".env.group"), "# @description where\nSTAGE=dev\n");
  write(path.join(PIPELINES_DIR, "Acme", "Web", "plain", ".env"), "MODE=ci\n");
  assert.equal(whyBranchRefused(plain), null, "only plain variables");

  const piped = mk("piped");
  write(path.join(PIPELINES_DIR, "Acme", "Web", "piped", ".env"), "# @secret\nSIGNING=x\n");
  assert.equal(whyBranchRefused(piped), "it has secret variables", "a marked secret in the pipeline");
  const named = mk("named");
  write(path.join(PIPELINES_DIR, "Acme", "Web", "named", ".env"), "DEPLOY_TOKEN=x\n");
  assert.equal(whyBranchRefused(named), "it has secret variables", "a key that looks secret");
  assert.equal(whyBranchRefused({ ...piped, safety: { branch: "allow" } }), null, "allow overrides");
  assert.equal(whyBranchRefused({ ...piped, safety: { branch: "refuse" } }), "its safety settings refuse one");

  write(path.join(PIPELINES_DIR, "Acme", ".env.group"), "API_KEY=x\n");
  assert.equal(whyBranchRefused(plain), "it has secret variables", "a secret in an enclosing group");
  write(path.join(PIPELINES_DIR, "Acme", ".env.group"), "STAGE=dev\n");
  assert.equal(whyBranchRefused(plain), null);

  write(path.join(dataDir, ".env.global"), "# @secret\nREGION=eu\n");
  assert.equal(whyBranchRefused(plain), "it has secret variables", "a secret app-wide");
  assert.equal(whyBranchRefused({ ...plain, safety: { branch: "allow" } }), null);
});

test("get_run and list_runs carry the branch only when the run has one", async () => {
  const { runSummary } = await import("../src/routes/mcp.js");
  const base = { id: "r", pipelineId: "p", pipelineName: "P", buildNumber: 1, status: "success", startTime: "2027-01-02T00:00:00Z", steps: [] };
  assert.equal(runSummary({ ...base, branch: "feature/x" }).branch, "feature/x");
  assert.equal("branch" in runSummary(base), false);
});

test("safety.branch is read from the file, checked, and does not make a run person-only", () => {
  assert.deepEqual(safetyOf({ branch: "refuse" }), { branch: "refuse" });
  assert.equal(safetyOf({ branch: "maybe" }), null);
  assert.deepEqual(fieldWarnings({ safety: { branch: "maybe" } }).map((w) => w.path), [["safety", "branch"]]);
  assert.deepEqual(fieldWarnings({ safety: { branch: "refuse" } }), []);
  const file: EZPIPELINEYAML = { id: "p", appName: "P", version: "1.0.0", description: "", steps: [], safety: { branch: "refuse" } };
  const p = normalizePipeline(file, {});
  assert.deepEqual(p.safety, { branch: "refuse" });
  assert.equal(needsPerson(p), false);
});

test("a branch name is one a checkout takes", () => {
  for (const ok of ["main", "release/2.4", "mothership/tsk_01ABC/run-pipeline-takes-a-branch", "feat+x"]) assert.ok(validBranch(ok), ok);
  for (const bad of ["-rf", "a b", "a..b", "x;rm", "$(id)", "a/", "x.lock", "--upload-pack=x", ""]) assert.ok(!validBranch(bad), bad);
});

test("the run records the branch it was asked to build, and only then", async () => {
  const { migrateBuildTriggeredBy } = await import("../src/migrations/009_build_triggered_by.js");
  const { migrateBuildProvenance } = await import("../src/migrations/010_build_provenance.js");
  const { migrateRunBranch } = await import("../src/migrations/025_run_branch.js");
  for (const m of [migrateBuildTriggeredBy, migrateBuildProvenance, migrateRunBranch]) m();
  migrateRunBranch(); // twice is fine
  const { BuildService } = await import("../src/services/BuildService.js");
  const s = BuildService.getInstance();
  const own = s.createBuild("p", "1.0.0", "ann");
  const asked = s.createBuild("p", "1.0.0", "ann");
  s.setBranch(asked, "mothership/tsk_1/x");
  assert.equal(s.getBuild(own).branch, null);
  assert.equal(s.getBuild(asked).branch, "mothership/tsk_1/x");
});
