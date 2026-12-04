// The release pipeline's side of the hand-off from a Mac (docs/RELEASING.md). `npm run release`
// on a Mac builds every installer and puts them on the GitHub release v<version>, with
// SHA256SUMS.txt last. This waits for that file, downloads the installers it lists, and checks
// each one against it, so publish-release.mjs can upload them to FileFreak.
//
//   node scripts/fetch-installers.mjs --repo <EZP_REPO_URL or owner/repo> [--wait <minutes>] <dir>
//
// Only macOS makes the Mac app, and outside a Mac the Windows installer needs Wine (on Arm, not
// even that), so the pipeline's own host builds none. The repository is public: no key is used.

import { createHash } from "node:crypto";
import { createWriteStream } from "node:fs";
import { mkdir, readFile, rm } from "node:fs/promises";
import { join, resolve } from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { fileURLToPath } from "node:url";

const ROOT = join(fileURLToPath(new URL(".", import.meta.url)), "..");

/** "owner/repo" from a GitHub clone address (https or git@), or from "owner/repo" itself. */
export function githubRepo(url) {
  const s = String(url ?? "").trim();
  const m = /^(?:https?:\/\/(?:[^@/]+@)?github\.com\/|(?:ssh:\/\/)?git@github\.com[:/])([\w.-]+)\/([\w.-]+?)(?:\.git)?\/?$/.exec(s)
    ?? /^([\w.-]+)\/([\w.-]+)$/.exec(s);
  return m ? `${m[1]}/${m[2]}` : null;
}

/** The installers SHA256SUMS.txt lists for this version, name to SHA-256. */
export function parseSums(text, version) {
  const out = new Map();
  for (const line of String(text).split("\n")) {
    const m = /^([0-9a-f]{64}) [ *](.+)$/i.exec(line.trim());
    if (m && m[2].startsWith(`ezpipeline-${version}-`) && !/[\\/]/.test(m[2])) out.set(m[2], m[1].toLowerCase());
  }
  return out;
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/**
 * Waits up to waitMs for the release's SHA256SUMS.txt, then downloads every installer it lists
 * into dir and checks it. A file that does not match is a release still being replaced: it
 * waits and tries again. Returns the names; throws when the time is up. now and pause are the
 * clock, which a test replaces so it means the same on a slow host.
 */
export async function fetchInstallers({ repo, version, dir, fetch = globalThis.fetch, waitMs = 0, pollMs = 30_000, log = console.log, now = Date.now, pause = sleep }) {
  const base = `https://github.com/${repo}/releases/download/v${version}`;
  const until = now() + waitMs;
  let said = 0;
  let last = "";
  for (;;) {
    const res = await fetch(`${base}/SHA256SUMS.txt`).catch((e) => ({ ok: false, status: e?.message ?? "no answer" }));
    if (res.ok) {
      const sums = parseSums(await res.text(), version);
      if (!sums.size) throw new Error(`SHA256SUMS.txt on the GitHub release v${version} lists no ezpipeline-${version} installer.`);
      const bad = await download(fetch, base, sums, dir);
      if (!bad) return [...sums.keys()];
      last = bad;
    } else last = res.status === 404 ? `no GitHub release v${version} with SHA256SUMS.txt yet` : `GitHub answered ${res.status}`;
    if (now() + pollMs > until) {
      throw new Error(`${last}. The installers come from a Mac: run \`npm run release\` there (docs/RELEASING.md), then run this pipeline again.`);
    }
    if (now() - said > 5 * 60_000) { log(`fetch-installers: waiting for the Mac's installers (${last}); run \`npm run release\` on a Mac`); said = now(); }
    await pause(pollMs);
  }
}

/** Downloads each file and checks it. null when all match, else what did not. */
async function download(fetch, base, sums, dir) {
  await rm(dir, { recursive: true, force: true });
  await mkdir(dir, { recursive: true });
  for (const [name, want] of sums) {
    let got = null;
    for (let tries = 1; tries <= 3 && got === null; tries++) {
      try {
        const res = await fetch(`${base}/${encodeURIComponent(name)}`);
        if (!res.ok || !res.body) throw new Error(`GitHub answered ${res.status}`);
        const hash = createHash("sha256");
        await pipeline(
          Readable.fromWeb(res.body),
          async function* (chunks) { for await (const c of chunks) { hash.update(c); yield c; } },
          createWriteStream(join(dir, name)),
        );
        got = hash.digest("hex");
      } catch (e) {
        if (tries === 3) return `${name} could not be downloaded (${e?.message ?? e})`;
        await sleep(2000 * tries);
      }
    }
    if (got !== want) return `${name} is not the file SHA256SUMS.txt lists (the release may still be going up)`;
  }
  return null;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  const opt = (n) => { const i = args.indexOf(`--${n}`); return i >= 0 ? args[i + 1] : undefined; };
  const dir = args.find((a, i) => !a.startsWith("--") && !args[i - 1]?.startsWith("--"));
  const repo = githubRepo(opt("repo"));
  if (!dir) { console.error("fetch-installers: say where to put them: node scripts/fetch-installers.mjs --repo <url> <dir>"); process.exit(1); }
  if (!repo) { console.error(`fetch-installers: ${opt("repo") ?? "no --repo"} is not a GitHub repository; the installers come from its GitHub release.`); process.exit(1); }
  const version = JSON.parse(await readFile(join(ROOT, "package.json"), "utf8")).version;
  const minutes = Number(opt("wait") ?? 0);
  try {
    console.log(`fetch-installers: v${version} from github.com/${repo}${minutes ? `, waiting up to ${minutes} min` : ""}`);
    const names = await fetchInstallers({ repo, version, dir: resolve(dir), waitMs: minutes * 60_000 });
    console.log(`fetch-installers: ${names.length} installers, each the file SHA256SUMS.txt lists:\n  ${names.join("\n  ")}`);
  } catch (e) {
    console.error(`fetch-installers: ${e?.message ?? e}`);
    process.exit(1);
  }
}
