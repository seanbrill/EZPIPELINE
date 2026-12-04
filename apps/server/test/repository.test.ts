// A pipeline's repository (2.2.0, f192 ③): `repository:` in its file, what its steps get, and
// the branches Watch a branch lists.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "fs";
import os from "os";
import path from "path";
import { fieldWarnings, normalizePipeline, repositoryOf } from "../src/services/pipelineFile.js";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "ezp-repo-"));
process.env.EZP_DATA_DIR = tmp;
const { parseBranches } = await import("../src/services/GitWatchService.js");
const { repoEnv } = await import("../src/controllers/EZPipelineController.js");

test("repository: a bare address, or a url and a branch; anything else is dropped", () => {
  assert.deepEqual(repositoryOf("git@github.com:acme/web.git"), { url: "git@github.com:acme/web.git" });
  assert.deepEqual(repositoryOf({ url: " git@github.com:acme/web.git ", branch: " main " }), { url: "git@github.com:acme/web.git", branch: "main" });
  assert.deepEqual(repositoryOf({ url: "x", branch: "" }), { url: "x" });
  for (const bad of [null, "", "  ", 3, [], { branch: "main" }, { url: 5 }]) assert.equal(repositoryOf(bad), null);
  const p = normalizePipeline({ id: "a", appName: "A", steps: [], repository: { url: "u", branch: "b", extra: 1 } } as any, {});
  assert.deepEqual(p.repository, { url: "u", branch: "b" });
  const q = normalizePipeline({ id: "a", appName: "A", steps: [], repository: 7 } as any, {});
  assert.equal("repository" in q, false);
});

test("an unknown repository field says it does nothing; url and branch do not", () => {
  const w = fieldWarnings({ repository: { url: "u", branch: "b", key: "deploy" } });
  assert.deepEqual(w.map((x) => x.path), [["repository", "key"]]);
  assert.deepEqual(fieldWarnings({ repository: "u" }), []);
});

test("steps get the pipeline's repository, or what a watch saw move", () => {
  const p = { repository: { url: "git@github.com:acme/web.git", branch: "main" } };
  assert.deepEqual(repoEnv(p, {}), { EZP_REPO_URL: "git@github.com:acme/web.git", EZP_REPO_BRANCH: "main" });
  assert.deepEqual(repoEnv(p, { repoUrl: "git@github.com:acme/web.git", branch: "release/2.2" }), { EZP_REPO_URL: "git@github.com:acme/web.git", EZP_REPO_BRANCH: "release/2.2" });
  // Another repository's watch: its branch, never the pipeline's.
  assert.deepEqual(repoEnv(p, { repoUrl: "git@github.com:acme/api.git" }), { EZP_REPO_URL: "git@github.com:acme/api.git" });
  assert.deepEqual(repoEnv({}, {}), {});
  assert.deepEqual(repoEnv({ repository: { url: "u" } }, {}), { EZP_REPO_URL: "u" });
});

test("branches: the default first, then by name", () => {
  const out = [
    "ref: refs/heads/main\tHEAD",
    "1111111111111111111111111111111111111111\tHEAD",
    "2222222222222222222222222222222222222222\trefs/heads/develop",
    "3333333333333333333333333333333333333333\trefs/heads/main",
    "4444444444444444444444444444444444444444\trefs/heads/release/2.2",
    "",
  ].join("\n");
  assert.deepEqual(parseBranches(out).map((b) => b.name), ["main", "develop", "release/2.2"]);
  assert.equal(parseBranches(out)[0].sha, "3".repeat(40));
  assert.deepEqual(parseBranches(""), []);
});

test.after(() => fs.rmSync(tmp, { recursive: true, force: true }));
