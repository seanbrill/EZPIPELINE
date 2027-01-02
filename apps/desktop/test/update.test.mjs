// The updater's choices, in plain Node (no Electron): which version, which file, whether it can be checked.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { AGAIN, checkable, createUpdater, EVERY, fileFor, FILES, newer, notesOf, offered, pickUpdate, RELEASES, releaseIn, untranslocated } from "../electron/update.mjs";
import { notesFrom, notesFromEntry, releaseNotes } from "../../../scripts/release-notes.mjs";

const ROOT_DIR = new URL("../../../", import.meta.url).pathname;
const sha = "a".repeat(64);
const rel = (version, names) => ({ version, files: names.map((name) => ({ name, system: /mac/.test(name) ? "macOS" : /win/.test(name) ? "Windows" : "Linux", arch: /arm64/.test(name) ? "arm64" : "x64", url: `https://x/${name}`, sha256: sha })) });
const all = (v) => rel(v, [`ezpipeline-${v}-mac-arm64.zip`, `ezpipeline-${v}-mac-arm64.dmg`, `ezpipeline-${v}-mac-x64.zip`, `ezpipeline-${v}-win-x64.exe`, `ezpipeline-${v}-linux-x86_64.AppImage`, `ezpipeline-${v}-linux-arm64.AppImage`]);

test("versions in order, a test version before its release", () => {
  assert.equal(newer("2.0.0", "2.0.1"), true);
  assert.equal(newer("2.0.1", "2.0.0"), false);
  assert.equal(newer("2.0.0", "2.0.0"), false);
  assert.equal(newer("2.1.0-beta.1", "2.1.0"), true);
  assert.equal(newer("2.0.9", "2.1.0-beta.1"), true);
  assert.equal(newer("v2.0.0", "2.0.10"), true);
});

test("a release copy is never offered a test version", () => {
  assert.deepEqual(offered([{ version: "2.1.0-beta.1" }, { version: "2.0.1" }], "2.0.0").map((r) => r.version), ["2.0.1"]);
  assert.deepEqual(offered([{ version: "2.1.0-beta.2" }], "2.1.0-beta.1").map((r) => r.version), ["2.1.0-beta.2"]);
});

test("the file for each system and chip: the Mac zip, the Windows installer, the AppImage", () => {
  const r = all("2.0.1");
  assert.equal(fileFor(r, "darwin", "arm64").name, "ezpipeline-2.0.1-mac-arm64.zip");
  assert.equal(fileFor(r, "darwin", "x64").name, "ezpipeline-2.0.1-mac-x64.zip");
  assert.equal(fileFor(r, "win32", "x64").name, "ezpipeline-2.0.1-win-x64.exe");
  assert.equal(fileFor(r, "win32", "arm64").name, "ezpipeline-2.0.1-win-x64.exe");
  assert.equal(fileFor(r, "linux", "arm64").name, "ezpipeline-2.0.1-linux-arm64.AppImage");
  assert.equal(fileFor(rel("2.0.1", ["ezpipeline-2.0.1-mac-arm64.dmg"]), "darwin", "arm64"), null);
});

test("the newest version with a file for this computer", () => {
  const newest = rel("2.2.0", ["ezpipeline-2.2.0-win-x64.exe"]);
  assert.equal(pickUpdate([all("2.0.1"), newest, all("2.1.0")], "2.0.0", "darwin", "arm64").version, "2.1.0");
  assert.equal(pickUpdate([all("1.9.0")], "2.0.0", "darwin", "arm64"), null);
});

test("only a file with a SHA-256 on record is installed by itself", () => {
  assert.equal(checkable({ sha256: sha }), true);
  assert.equal(checkable({ sha256: "not recorded" }), false);
  assert.equal(checkable({}), false);
});

test("the real app behind a translocated copy", () => {
  const mounts = "/Users/x/Downloads/EZPipeline.app on /private/var/folders/ab/T/AppTranslocation/1234 (nullfs, local)\n";
  assert.equal(untranslocated("/Applications/EZPipeline.app", mounts), "/Applications/EZPipeline.app");
  assert.equal(untranslocated("/private/var/folders/ab/T/AppTranslocation/1234/d/EZPipeline.app", mounts), "/Users/x/Downloads/EZPipeline.app");
  assert.equal(untranslocated("/private/var/folders/ab/T/AppTranslocation/9999/d/EZPipeline.app", mounts), null);
});

test("a release's notes: the version commit's message, without its prefix, version and trailers", () => {
  const msg = "feat: a calmer block, and phones (2.1.0)\n\nNew:\n- **Phones.** Scan a code.\n\nCo-Authored-By: Someone <x@example.com>\n";
  assert.equal(notesFrom(msg, "2.1.0", new Date("2026-12-04T10:00:00Z")),
    "# EZPipeline 2.1.0\n\n_2026-12-04_\n\nA calmer block, and phones\n\nNew:\n- **Phones.** Scan a code.\n");
  assert.equal(notesFrom("fix(ui)!: Thing (v2.1.1-beta.1)", "2.1.1-beta.1", new Date("2026-12-04")), "# EZPipeline 2.1.1-beta.1\n\n_2026-12-04_\n\nThing\n");
});

test("a release's notes come from its changelog entry, in the same shape", () => {
  const warnings = [];
  const md = releaseNotes(ROOT_DIR, "2.3.0", () => assert.fail("the commit message is not read"), (m) => warnings.push(m));
  assert.match(md, /^# EZPipeline 2\.3\.0\n\n_2026-12-06_\n\nNew:\n- \*\*Webhooks\.\*\* EZPipeline posts/);
  assert.match(md, /\n\nFixed:\n- A run no longer says Succeeded while its last step is still running\.\n$/);
  assert.deepEqual(warnings, []);
  assert.equal(notesFromEntry({ date: "2026-01-02", notes: [["Fixed:", "a bug."]] }, "1.0.0"), "# EZPipeline 1.0.0\n\n_2026-01-02_\n\nFixed:\n- A bug.\n");
});

test("a version with no changelog entry falls back to the commit message and warns", () => {
  const warnings = [];
  const md = releaseNotes(ROOT_DIR, "99.0.0", () => "feat: Thing (99.0.0)\n\nNew:\n- **A.** b\n", (m) => warnings.push(m));
  assert.match(md, /^# EZPipeline 99\.0\.0\n\n_\d{4}-\d{2}-\d{2}_\n\nThing\n\nNew:\n- \*\*A\.\*\* b\n$/);
  assert.equal(warnings.length, 1);
  assert.match(warnings[0], /no entry for 99\.0\.0/);
});

// A release folder as FileFreak's public answers give it: v2.1.0 with an installer, NOTES.md and SHA256SUMS.txt.
const id = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
function folder({ version = "2.1.0", notes = "# EZPipeline 2.1.0\n\nNew:\n- **Phones.**\n" } = {}) {
  const zip = `ezpipeline-${version}-mac-arm64.zip`;
  const answers = new Map([
    [`${FILES}/api/public/files/${RELEASES}/items?offset=0&limit=200`, { items: [{ id: id(1), kind: "folder", name: `v${version}` }], nextOffset: null }],
    [`${FILES}/api/public/files/${id(1)}/items?offset=0&limit=200`, { items: [
      { id: id(2), kind: "file", name: zip, sizeBytes: 117440512 },
      ...(notes ? [{ id: id(3), kind: "file", name: "NOTES.md" }] : []),
      { id: id(4), kind: "file", name: "SHA256SUMS.txt" },
    ], nextOffset: null }],
    [`${FILES}/api/public/files/${id(3)}/raw`, notes],
    [`${FILES}/api/public/files/${id(4)}/raw`, `${sha}  ${zip}\n`],
  ]);
  const asked = [];
  const fetch = async (url) => {
    asked.push(url);
    if (!answers.has(url)) return { ok: false, status: 404 };
    const v = answers.get(url);
    return { ok: true, status: 200, json: async () => v, text: async () => String(v) };
  };
  return { fetch, asked };
}

test("a version's notes and file sizes come from its folder; a release without NOTES.md has none", async () => {
  const r = await releaseIn(folder().fetch, { version: "2.1.0", id: id(1) });
  assert.equal(r.finished, true);
  assert.match(r.notes, /Phones/);
  assert.equal(r.files[0].size, 117440512);
  assert.equal(r.files[0].sha256, sha);
  assert.equal((await releaseIn(folder({ notes: null }).fetch, { version: "2.1.0", id: id(1) })).notes, null);
  assert.match(await notesOf(folder().fetch, "2.1.0"), /Phones/);
  assert.equal(await notesOf(folder().fetch, "9.9.9"), null);
  assert.equal(pickUpdate([{ ...all("2.1.0"), notes: "N" }], "2.0.0", "darwin", "arm64").notes, "N");
});

// The updater with a fake Electron: its own userData, a version, and FileFreak's answers.
function updater({ version = "2.1.0", prefs, fetch = folder().fetch, now } = {}) {
  const data = mkdtempSync(join(tmpdir(), "ezp-update-"));
  if (prefs) writeFileSync(join(data, "updates.json"), JSON.stringify(prefs));
  const states = [];
  const app = { getPath: (k) => (k === "exe" ? join(data, "EZPipeline") : data), getVersion: () => version, isPackaged: true, relaunch() {} };
  // A Mac on Arm wherever the test runs: the folder below has that file only. The release
  // pipeline runs these tests on Linux too, where an updater left to its host found no file.
  const u = createUpdater({ app, net: { fetch }, BrowserWindow: { getAllWindows: () => [] } }, { version, feed: "", onChange: (s) => states.push(s), quit() {}, platform: "darwin", arch: "arm64", now });
  return { u, states, prefs: () => JSON.parse(readFileSync(join(data, "updates.json"), "utf8")) };
}
const settle = () => new Promise((r) => setTimeout(r, 20));

test("the first start of a new version says so once, with its notes", async () => {
  // Updated by this updater: the notes it kept.
  let t = updater({ prefs: { auto: false, lastVersion: "2.0.5", updated: { from: "2.0.5", to: "2.1.0", notes: "kept" } } });
  t.u.start();
  assert.equal(t.u.state.phase, "updated");
  assert.equal(t.u.state.from, "2.0.5");
  assert.equal(t.u.state.notes, "kept");
  assert.equal(t.prefs().lastVersion, "2.1.0");
  assert.equal(t.prefs().updated, null);
  t.u.dismiss();
  assert.equal(t.u.state.phase, "idle");

  // From a copy before 2.1.0 (it kept no lastVersion) or by hand: the notes come from the release.
  t = updater({ prefs: { auto: false } });
  t.u.start();
  assert.equal(t.u.state.phase, "updated");
  assert.equal(t.u.state.from, null);
  await settle();
  assert.match(t.u.state.notes, /Phones/);

  // The same version again, a newly installed copy, or an older one: nothing to say.
  for (const prefs of [{ auto: false, lastVersion: "2.1.0" }, undefined, { auto: false, lastVersion: "2.2.0" }]) {
    t = updater({ prefs });
    t.u.start();
    assert.equal(t.u.state.phase, "idle", JSON.stringify(prefs));
  }
});

test("a dismissed version stays hidden until a newer one, unless asked", async () => {
  const t = updater({ version: "2.0.5", prefs: { auto: false, lastVersion: "2.0.5" } });
  const s = await t.u.check();
  // A copy that runs from no app bundle cannot replace itself: it is offered the Downloads page, with the notes.
  assert.equal(s.phase, "manual");
  assert.equal(s.version, "2.1.0");
  assert.match(s.notes, /Phones/);
  assert.equal(s.size, 117440512);
  t.u.dismiss();
  assert.equal(t.prefs().skipped, "2.1.0");
  assert.equal((await t.u.check()).phase, "current");
  assert.equal((await t.u.check({ manual: true })).phase, "manual");
});

test("the updated note stays up while it looks for a newer version", async () => {
  const t = updater({ prefs: { auto: false, lastVersion: "2.0.5", updated: { to: "2.1.0", notes: "kept" } } });
  t.u.start();
  const s = await t.u.check();
  assert.equal(s.phase, "updated");
  assert.ok(!t.states.some((x) => x.phase === "checking"));
});

test("on its own it looks quietly: the card stays while it looks, and a look that fails changes nothing", async () => {
  const f = folder();
  let down = false;
  const fetch = (url) => (down ? Promise.reject(new Error("offline")) : f.fetch(url));
  const t = updater({ version: "2.0.5", prefs: { auto: false, lastVersion: "2.0.5" }, fetch });
  assert.equal((await t.u.check()).phase, "manual");
  const seen = t.states.length;

  // Asleep or offline: the offer stays up, with no "checking" in between and no failure.
  down = true;
  const s = await t.u.check();
  assert.equal(s.phase, "manual");
  assert.equal(s.version, "2.1.0");
  assert.deepEqual(t.states.slice(seen).map((x) => x.phase), []);

  // Asked, it says what it is doing and what went wrong.
  assert.equal((await t.u.check({ manual: true })).phase, "failed");
  assert.deepEqual(t.states.slice(seen).map((x) => x.phase), ["checking", "failed"]);

  // The next look that works puts the offer back, so the red dot does not stay.
  down = false;
  assert.equal((await t.u.check()).phase, "manual");
});

test("waking or coming to the front looks only when it last looked a while ago, and only with updates on", async () => {
  let clock = 1_800_000_000_000;
  const f = folder();
  const t = updater({ version: "2.0.5", prefs: { lastVersion: "2.0.5" }, fetch: f.fetch, now: () => clock });
  await t.u.check();
  const asked = f.asked.length;
  clock += AGAIN - 1000;
  t.u.nudge();
  await settle();
  assert.equal(f.asked.length, asked, "looked a moment ago: no new look");
  clock += 2000;
  t.u.nudge();
  await settle();
  assert.ok(f.asked.length > asked, "a while since the last look: it looks");

  const off = folder();
  const u = updater({ version: "2.0.5", prefs: { auto: false, lastVersion: "2.0.5" }, fetch: off.fetch, now: () => clock });
  u.u.nudge();
  await settle();
  assert.equal(off.asked.length, 0, "updates turned off: it never looks by itself");
});

test("it looks on its own every 30 minutes", () => {
  assert.equal(EVERY, 30 * 60 * 1000);
});
