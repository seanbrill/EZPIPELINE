// The release image (Dockerfile) and the development image (apps/server/Dockerfile)
// give pipelines the same tools. 2.0.0 and 2.0.1 shipped a release image without
// python3-venv, psql, ICU and GitHub's host keys, so a deploy that ran on the
// development image failed on the one people install.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = (rel: string) => readFileSync(new URL(rel, import.meta.url), "utf8");
const release = read("../../../Dockerfile");
const dev = read("../Dockerfile");

/**
 * The packages of every `apt-get install` in a Dockerfile's last stage: what the running
 * container has. The release image's builder stage has a compiler too, and that one is gone
 * by the time a pipeline runs.
 */
function aptPackages(src: string): Set<string> {
  const out = new Set<string>();
  const last = src.slice(Math.max(0, ...[...src.matchAll(/^FROM /gm)].map((m) => m.index ?? 0)));
  const joined = last.replace(/\\\n/g, " ");
  for (const m of joined.matchAll(/apt-get install[^\n&]*?--no-install-recommends([^\n&]*)/g)) {
    for (const p of m[1].trim().split(/\s+/)) if (p && !p.startsWith("-")) out.add(p);
  }
  return out;
}

test("the release image installs every tool the development image does", () => {
  const missing = [...aptPackages(dev)].filter((p) => !aptPackages(release).has(p));
  assert.deepEqual(missing, [], `Dockerfile lacks ${missing.join(", ")}, which apps/server/Dockerfile installs`);
});

test("a pipeline in the release image can compile a native module", () => {
  // 2.2.0's release, run in This computer's container: better-sqlite3 had no prebuilt
  // binary for its Node on Arm, and npm ci stopped at "not found: make".
  for (const p of ["make", "g++", "python3"]) assert.ok(aptPackages(release).has(p), `the release image's last stage lacks ${p}`);
});

test("the release image trusts github.com by its published keys and uses the data folder's key", () => {
  for (const fp of [
    "SHA256:+DiY3wvvV6TuJJhbpZisF/zLDA0zPMSvHdkr4UvCOqU",
    "SHA256:uNiVztksCsDhcc0u9e8BujQXVUpKZIDTMczCvj3tD2s",
    "SHA256:p2QAMXNIC1TJYWeIOttrVc98/R1BUFWu3/LiyKgUfQM",
  ]) assert.ok(release.includes(fp), `missing ${fp}`);
  assert.match(release, /IdentityFile \/app\/apps\/server\/data\/ssh\/id_ed25519/);
  assert.match(release, /StrictHostKeyChecking yes/);
});

test("the release image's data folder is the one the development image mounts", () => {
  // compile/src lands in /app/apps/server/src, and config resolves apps/server/data from /app.
  assert.match(release, /COPY --from=builder \/app\/apps\/server\/compile\/src \.\/apps\/server\/src/);
  assert.match(release, /COPY --from=builder \/app\/ezpipeline\.config\.json \.\//);
  assert.match(read("../../../ezpipeline.config.json"), /"data":\s*"apps\/server\/data"/);
});
