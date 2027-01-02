// `npm run release`, on a Mac: build every installer and hand them to the release pipeline
// through the GitHub release v<version> (docs/RELEASING.md). Only macOS makes the Mac app, and
// a Mac makes the Windows and Linux ones too, so every installer comes from here. The pipeline
// waits for them (scripts/fetch-installers.mjs) and uploads them to FileFreak with the key it
// holds: this Mac needs no FileFreak key, only GitHub's CLI signed in.
//
//   1. raise the version, commit, push (the push starts the pipeline, which waits)
//   2. npm run release
//
// It builds from the pushed commit, with nothing uncommitted, so the installers are that commit.
// SHA256SUMS.txt goes up last: until it is there, the pipeline takes the release as going up.

import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { mkdtemp, readdir, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { releaseNotes } from "./release-notes.mjs";

const ROOT = join(fileURLToPath(new URL(".", import.meta.url)), "..");
const DIST = join(ROOT, "apps/desktop/dist");
const INSTALLER = /\.(dmg|zip|exe|msi|appimage|deb|rpm)$/i;
/** A file each system's app updates itself with: the release check wants all of them. */
export const NEEDED = ["-mac-arm64.zip", "-mac-x64.zip", "-win-x64.exe", "-linux-x86_64.AppImage", "-linux-arm64.AppImage"];

const fail = (m) => { console.error(`\nrelease: ${m}`); process.exit(1); };
const git = (...a) => execFileSync("git", ["-C", ROOT, ...a], { encoding: "utf8" }).trim();
const gh = (...a) => execFileSync("gh", a, { cwd: ROOT, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
/** Runs a command where the person can see it; the FileFreak keys are never in its reach. */
const run = (cmd, args, cwd = ROOT, env = {}) => {
  const clean = { ...process.env, ...env };
  for (const k of ["FILEFREAK_KEY", "FILEFREAK_SITE_KEY", "FILEFREAK_IMAGE_KEY"]) delete clean[k];
  const r = spawnSync(cmd, args, { cwd, env: clean, stdio: "inherit" });
  if (r.status !== 0) fail(`${cmd} ${args.join(" ")} failed (exit ${r.status ?? r.signal}).`);
};
const sha256 = (file) => new Promise((ok, no) => {
  const h = createHash("sha256");
  createReadStream(file).on("data", (c) => h.update(c)).on("error", no).on("end", () => ok(h.digest("hex")));
});

if (process.platform !== "darwin") fail("run this on a Mac: only macOS makes the Mac app.");
const version = JSON.parse(await readFile(join(ROOT, "package.json"), "utf8")).version;
const tag = `v${version}`;

// 1. Nothing to do if FileFreak has it: the pipeline would skip these anyway.
const published = spawnSync(process.execPath, [join(ROOT, "scripts/release-check.mjs"), "--exists"], { cwd: ROOT, encoding: "utf8" });
if (published.status === 0) fail(`${tag} is already published on FileFreak. Raise the version first.`);

// 2. The installers are a pushed commit, so the pipeline's notes and code are the same ones.
if (git("status", "--porcelain", "--untracked-files=no")) fail("commit or stash your changes first: the installers are built from a commit.");
try { execFileSync("gh", ["auth", "status"], { stdio: "ignore" }); } catch { fail("GitHub's CLI is not signed in. Run: gh auth login"); }
const head = git("rev-parse", "HEAD");
git("fetch", "--quiet", "origin");
if (!git("branch", "-r", "--contains", head)) fail(`push first: ${head.slice(0, 7)} is not on GitHub, and the release is made from it.`);
console.log(`release: ${tag} from ${head.slice(0, 7)} ${git("log", "-1", "--format=%s")}`);

// 3. Build every system's installers, from the lockfiles' packages as the pipeline's tests had
//    them: a checkout's own can be older (2.2.0's first try lacked a font the client had
//    started using, and the build stopped).
run("npm", ["ci", "--no-audit", "--no-fund"]);
run("npm", ["ci", "--no-audit", "--no-fund"], join(ROOT, "apps/desktop"));
run(process.execPath, [join(ROOT, "apps/desktop/scripts/dist.mjs"), "--all"], ROOT, { NODE_ENV: "production" });

const files = (await readdir(DIST)).filter((f) => INSTALLER.test(f) && f.startsWith(`ezpipeline-${version}-`)).sort();
const missing = NEEDED.filter((end) => !files.some((f) => f.endsWith(end)));
if (missing.length) fail(`the build made no ${missing.map((m) => `ezpipeline-${version}${m}`).join(", ")}.`);

// 4. Their SHA-256s, and the notes the GitHub release shows.
const work = await mkdtemp(join(tmpdir(), "ezp-release-"));
const sums = [];
for (const f of files) sums.push(`${await sha256(join(DIST, f))}  ${f}`);
await writeFile(join(work, "SHA256SUMS.txt"), sums.join("\n") + "\n");
await writeFile(join(work, "NOTES.md"), releaseNotes(ROOT, version, () => git("log", "-1", "--format=%B")));

// 5. The GitHub release. One for this version from before (it was never published, as 1 checked)
//    goes first, tag and all, so the release is this commit's and nothing old is mixed in.
const exists = spawnSync("gh", ["release", "view", tag], { cwd: ROOT, stdio: "ignore" }).status === 0;
if (exists) { console.log(`release: replacing the GitHub release ${tag}, which was never published`); gh("release", "delete", tag, "--cleanup-tag", "--yes"); }
console.log(`release: uploading ${files.length} installers to the GitHub release ${tag}`);
run("gh", ["release", "create", tag, ...files.map((f) => join(DIST, f)), "--target", head, "--title", `EZPipeline ${version}`, "--notes-file", join(work, "NOTES.md")]);
run("gh", ["release", "upload", tag, join(work, "SHA256SUMS.txt")]);

console.log(`\nrelease: ${tag} is on GitHub with ${files.length} installers and SHA256SUMS.txt.`);
console.log("release: the release pipeline uploads them to FileFreak. If its run already gave up waiting, run it again.");
