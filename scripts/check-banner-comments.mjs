// Banner comments (a line of box-drawing or dashes that splits a file into
// sections) must not come back. The project's "No marker comments" rule says so,
// but nothing enforces it.
//
// This is not already covered, and here is why.
//
// ESLint's built-in rules cannot match comment text this precisely. `no-warning-comments`
// only looks for TODO and FIXME words, and `max-len` and `no-inline-comments` do not
// look at comment content at all. A banner is a shape, not a word, so it needs a
// custom pattern, and a custom ESLint rule needs a plugin. A new package needs
// Sean's approval first, and this check is small enough to run on Node alone.
//
// The pattern is deliberately narrow. Only a comment opener (`//`, `/*` or the `*`
// of a block comment) followed by a box-drawing run or three or more dashes or equals
// signs counts. `--flag` names in comments, such as `// --ignore-scripts`, have two
// dashes and a letter, so they pass.

import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const SCANNED_DIRS = ["apps", "scripts"];
const EXTENSIONS = /\.(ts|tsx|js|mjs|css)$/;

// Build output and dependency folders. Anything dot-prefixed is skipped too.
const SKIPPED_DIRS = new Set(["node_modules", "dist", "build", "release", "out", "coverage", "target"]);

const BANNER = /(\/\/|\/\*+|^\s*\*)\s*(──|-{3,}|={3,})/;

function walk(dir) {
  const out = [];
  for (const name of readdirSync(dir)) {
    if (name.startsWith(".") || SKIPPED_DIRS.has(name)) continue;
    const p = join(dir, name);
    if (statSync(p).isDirectory()) out.push(...walk(p));
    else if (EXTENSIONS.test(p)) out.push(p);
  }
  return out;
}

const files = SCANNED_DIRS.flatMap((d) => walk(join(ROOT, d)));
if (files.length === 0) throw new Error(`no source under ${ROOT} - this check read nothing`);

const problems = [];

for (const file of files) {
  const lines = readFileSync(file, "utf8").split("\n");
  lines.forEach((text, i) => {
    if (!BANNER.test(text)) return;
    problems.push(`${relative(ROOT, file)}:${i + 1}  ${text.trim()}`);
  });
}

if (problems.length === 0) {
  console.log(`ok    ${files.length} files scanned, no banner comments`);
  process.exit(0);
}

console.log("FAIL  banner comment found (rule: No marker comments)");
for (const p of problems) console.log(`    ${p}`);
console.log("      Delete the banner. If the section needs a name, write a sentence in its place");
console.log("      that says why the code is there.");
process.exit(1);
