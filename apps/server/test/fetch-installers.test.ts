// The release pipeline's side of the hand-off from a Mac (scripts/fetch-installers.mjs): it
// waits for the GitHub release's SHA256SUMS.txt, and uploads only files that match it.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fetchInstallers, githubRepo, parseSums } from "../../../scripts/fetch-installers.mjs";

const V = "2.2.0";
const BASE = `https://github.com/o/r/releases/download/v${V}`;
const sha = (s: string) => createHash("sha256").update(s).digest("hex");
const files: Record<string, string> = { [`ezpipeline-${V}-mac-arm64.zip`]: "mac zip", [`ezpipeline-${V}-win-x64.exe`]: "windows" };
const sums = (f = files) => Object.entries(f).map(([n, body]) => `${sha(body)}  ${n}`).join("\n") + "\n";

/** A clock that only moves when the fetch pauses: the same on any host, however slow. */
function clock() {
  let t = 1_000_000;
  return { now: () => t, pause: async (ms: number) => { t += ms; } };
}

/** A GitHub release that answers what `serve` holds now; every URL asked is kept. */
function github(serve: { sums: string | null; files: Record<string, string> }) {
  const asked: string[] = [];
  const fetch = async (url: string) => {
    asked.push(url);
    const name = decodeURIComponent(url.slice(BASE.length + 1));
    const body = name === "SHA256SUMS.txt" ? serve.sums : serve.files[name];
    return body == null ? new Response("Not Found", { status: 404 }) : new Response(body);
  };
  return { fetch, asked };
}

test("a GitHub clone address, either kind, is its owner/repo", () => {
  assert.equal(githubRepo("https://github.com/seanbrill/EZPIPELINE.git"), "seanbrill/EZPIPELINE");
  assert.equal(githubRepo("git@github.com:seanbrill/EZPIPELINE.git"), "seanbrill/EZPIPELINE");
  assert.equal(githubRepo("ssh://git@github.com/seanbrill/EZPIPELINE"), "seanbrill/EZPIPELINE");
  assert.equal(githubRepo("seanbrill/EZPIPELINE"), "seanbrill/EZPIPELINE");
  assert.equal(githubRepo("https://gitlab.com/a/b.git"), null);
  assert.equal(githubRepo(undefined), null);
});

test("SHA256SUMS.txt: this version's installers only, never a path", () => {
  const got = parseSums(`${sha("a")}  ezpipeline-${V}-mac-arm64.zip\n${sha("b")} *ezpipeline-2.1.0-win-x64.exe\n${sha("c")}  ../ezpipeline-${V}-x.exe\nnot a line\n`, V);
  assert.deepEqual([...got.keys()], [`ezpipeline-${V}-mac-arm64.zip`]);
});

test("it waits for the Mac, then downloads and checks every installer", async () => {
  const serve = { sums: null as string | null, files: {} as Record<string, string> };
  const gh = github(serve);
  const dir = join(mkdtempSync(join(tmpdir(), "ezp-fetch-")), "installers");
  let polls = 0;
  const said: string[] = [];
  const names = await fetchInstallers({
    repo: "o/r", version: V, dir, waitMs: 60_000, pollMs: 30_000, log: (m: string) => said.push(m), ...clock(),
    fetch: async (url: string) => {
      // The Mac's upload lands after a few looks: installers first, SHA256SUMS.txt last.
      if (url.endsWith("SHA256SUMS.txt") && ++polls === 3) { serve.files = files; serve.sums = sums(); }
      return gh.fetch(url);
    },
  });
  assert.deepEqual(names.sort(), Object.keys(files).sort());
  assert.deepEqual(readdirSync(dir).sort(), Object.keys(files).sort());
  for (const [n, body] of Object.entries(files)) assert.equal(readFileSync(join(dir, n), "utf8"), body);
  assert.match(said[0], /waiting for the Mac's installers.*npm run release/);
});

test("a file that does not match is a release still going up: it waits, then gives up saying so", async () => {
  const gh = github({ sums: sums(), files: { ...files, [`ezpipeline-${V}-win-x64.exe`]: "an older build" } });
  const dir = join(mkdtempSync(join(tmpdir(), "ezp-fetch-")), "installers");
  await assert.rejects(
    fetchInstallers({ repo: "o/r", version: V, dir, fetch: gh.fetch, waitMs: 120_000, pollMs: 30_000, log() {}, ...clock() }),
    /win-x64\.exe is not the file SHA256SUMS\.txt lists.*npm run release/,
  );
  // At 0, 30, 60, 90 and 120 seconds: the next look would be past the wait.
  assert.equal(gh.asked.filter((u) => u.endsWith("SHA256SUMS.txt")).length, 5, "it looked again, until the wait was up");
});

test("no release at all, and no waiting: it says where installers come from", async () => {
  const gh = github({ sums: null, files: {} });
  await assert.rejects(
    fetchInstallers({ repo: "o/r", version: V, dir: join(tmpdir(), "ezp-none"), fetch: gh.fetch, waitMs: 0, pollMs: 30_000, log() {}, ...clock() }),
    /no GitHub release v2\.2\.0 with SHA256SUMS\.txt yet\. The installers come from a Mac: run `npm run release`/,
  );
});
