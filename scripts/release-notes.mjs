// A release's notes (2.1.0, design f182): published beside the installers as NOTES.md, where
// the app's update card and What's new read it. They come from the version's entry in
// apps/site/content/changelog.json (notesFromEntry); only when that has no entry for the
// version do they come from HEAD's commit message (notesFrom), as below. Under Mothership HEAD
// is a squash or merge commit whose message is not a release's notes, hence the entry first.
//
//   feat: a calmer pipeline block (2.1.0)        becomes   # EZPipeline 2.1.0
//                                                          _2026-12-04_
//   New:                                                   A calmer pipeline block
//   - **In a container.** Choose how it runs.              New:
//   Co-Authored-By: ...                                    - **In a container.** Choose how it runs.
//
// The type prefix ("feat:") and the version in brackets come off the subject, and git
// trailers (Co-Authored-By:, Signed-off-by:) off the end. The rest stays as written: the
// app shows New, Better and Fixed when the message has them, and every bullet when not.

import { readFileSync } from "node:fs";
import { join } from "node:path";

const TRAILER = /^[A-Za-z][A-Za-z-]*-[Bb]y: /;

/** NOTES.md for `version`, from a commit message. */
export function notesFrom(message, version, date = new Date()) {
  const lines = String(message ?? "").replace(/\r\n/g, "\n").trimEnd().split("\n");
  while (lines.length && (TRAILER.test(lines.at(-1)) || !lines.at(-1).trim())) lines.pop();
  const subject = (lines.shift() ?? "")
    .replace(/^[a-z]+(\([^)]*\))?!?:\s*/i, "")
    .replace(/\s*\(v?\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?\)\s*$/, "")
    .trim();
  const body = lines.join("\n").trim();
  const day = date.toISOString().slice(0, 10);
  const head = `# EZPipeline ${version}\n\n_${day}_\n`;
  const summary = subject ? `\n${subject.charAt(0).toUpperCase()}${subject.slice(1)}\n` : "";
  return `${head}${summary}${body ? `\n${body}\n` : ""}`;
}

/** The changelog entry for `version` (`{ version, date, notes: [[lead, text], ...] }`), or null. */
export function changelogEntry(root, version) {
  try {
    const file = join(root, "apps/site/content/changelog.json");
    const entry = JSON.parse(readFileSync(file, "utf8")).entries?.find((e) => e.version === version);
    return entry && Array.isArray(entry.notes) && entry.notes.length ? entry : null;
  } catch {
    return null;
  }
}

/** NOTES.md for `version` from its changelog entry: a "Fixed:" note goes under Fixed, the rest under New. */
export function notesFromEntry(entry, version) {
  const made = [];
  const fixed = [];
  for (const [lead, text] of entry.notes) {
    if (/^fix(ed|es)?:?$/i.test(lead.trim())) fixed.push(`- ${text.charAt(0).toUpperCase()}${text.slice(1)}`);
    else made.push(`- **${lead}** ${text}`);
  }
  const sections = [];
  if (made.length) sections.push(`New:\n${made.join("\n")}`);
  if (fixed.length) sections.push(`Fixed:\n${fixed.join("\n")}`);
  return `# EZPipeline ${version}\n\n_${entry.date}_\n\n${sections.join("\n\n")}\n`;
}

/**
 * The notes to publish: the changelog entry's, else `message()`'s (read only then), saying so
 * through `warn`.
 */
export function releaseNotes(root, version, message, warn = console.warn) {
  const entry = changelogEntry(root, version);
  if (entry) return notesFromEntry(entry, version);
  warn(`release notes: apps/site/content/changelog.json has no entry for ${version}; using the last commit's message instead`);
  return notesFrom(message(), version);
}
