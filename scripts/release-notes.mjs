// A release's notes (2.1.0, design f182): the version commit's message, published beside the
// installers as NOTES.md, where the app's update card and What's new read it.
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
