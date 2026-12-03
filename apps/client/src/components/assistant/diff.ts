/**
 * A line diff for the assistant's change card: what the file was, what it is,
 * the changed lines with a little of what surrounds them, and the long
 * unchanged stretches folded. Pipeline files are short, so a plain longest
 * common subsequence is fast enough; past a size where it would not be, the
 * card says how many lines changed instead.
 */
import { parse } from 'yaml';

export type Line = { kind: 'same' | 'add' | 'del'; text: string } | { kind: 'fold'; count: number };

const CONTEXT = 2;
const MAX_CELLS = 4_000_000;

export function diffLines(before: string, after: string): Line[] | null {
  const a = before.replace(/\n$/, '').split('\n');
  const b = after.replace(/\n$/, '').split('\n');
  if (!before) return b.map((text) => ({ kind: 'add', text }));
  // The same lines at either end need no table.
  let start = 0;
  while (start < a.length && start < b.length && a[start] === b[start]) start++;
  let endA = a.length, endB = b.length;
  while (endA > start && endB > start && a[endA - 1] === b[endB - 1]) { endA--; endB--; }
  const x = a.slice(start, endA), y = b.slice(start, endB);
  if (x.length * y.length > MAX_CELLS) return null;

  // lcs[i][j]: the longest common run of x[i..] and y[j..].
  const w = y.length + 1;
  const lcs = new Uint32Array((x.length + 1) * w);
  for (let i = x.length - 1; i >= 0; i--) {
    for (let j = y.length - 1; j >= 0; j--) {
      lcs[i * w + j] = x[i] === y[j] ? lcs[(i + 1) * w + j + 1] + 1 : Math.max(lcs[(i + 1) * w + j], lcs[i * w + j + 1]);
    }
  }
  const mid: Line[] = [];
  let i = 0, j = 0;
  while (i < x.length && j < y.length) {
    if (x[i] === y[j]) { mid.push({ kind: 'same', text: x[i] }); i++; j++; }
    else if (lcs[(i + 1) * w + j] >= lcs[i * w + j + 1]) mid.push({ kind: 'del', text: x[i++] });
    else mid.push({ kind: 'add', text: y[j++] });
  }
  while (i < x.length) mid.push({ kind: 'del', text: x[i++] });
  while (j < y.length) mid.push({ kind: 'add', text: y[j++] });

  const all: Line[] = [
    ...a.slice(0, start).map((text) => ({ kind: 'same' as const, text })),
    ...mid,
    ...a.slice(endA).map((text) => ({ kind: 'same' as const, text })),
  ];
  return fold(all);
}

/** Unchanged lines more than CONTEXT away from a change become one "N unchanged lines". */
function fold(lines: Line[]): Line[] {
  const near = lines.map(() => false);
  lines.forEach((l, k) => {
    if (l.kind === 'same') return;
    for (let d = -CONTEXT; d <= CONTEXT; d++) if (lines[k + d]) near[k + d] = true;
  });
  const out: Line[] = [];
  let run = 0;
  lines.forEach((l, k) => {
    if (l.kind !== 'same' || near[k]) {
      if (run) out.push({ kind: 'fold', count: run });
      run = 0;
      out.push(l);
    } else run++;
  });
  if (run) out.push({ kind: 'fold', count: run });
  return out;
}

/** "1 step added", "Test and Lint removed", or a count of lines: what the change did, in words. */
export function describeChange(before: string, after: string, lines: Line[] | null): string {
  const names = (text: string): string[] | null => {
    try {
      const doc = parse(text) as { steps?: unknown } | null;
      if (!doc || !Array.isArray(doc.steps)) return null;
      return doc.steps.map((s) => (s && typeof s === 'object' && typeof (s as { name?: unknown }).name === 'string' ? (s as { name: string }).name : '?'));
    } catch { return null; }
  };
  if (!before) return 'New file';
  const was = names(before), now = names(after);
  const parts: string[] = [];
  if (was && now) {
    // Counted by name, so a second step called the same as one already there is still "added".
    const tally = (xs: string[]) => xs.reduce((m, x) => m.set(x, (m.get(x) ?? 0) + 1), new Map<string, number>());
    const a = tally(was), b = tally(now);
    let added = 0, removed = 0;
    for (const k of new Set([...a.keys(), ...b.keys()])) {
      const d = (b.get(k) ?? 0) - (a.get(k) ?? 0);
      if (d > 0) added += d; else removed -= d;
    }
    if (added) parts.push(`${added} step${added === 1 ? '' : 's'} added`);
    if (removed) parts.push(`${removed} step${removed === 1 ? '' : 's'} removed`);
    if (!added && !removed && was.join('\n') !== now.join('\n')) parts.push('steps reordered');
  }
  if (parts.length) return `Steps · ${parts.join(', ')}`;
  if (lines) {
    const add = lines.filter((l) => l.kind === 'add').length;
    const del = lines.filter((l) => l.kind === 'del').length;
    if (add) parts.push(`${add} line${add === 1 ? '' : 's'} added`);
    if (del) parts.push(`${del} line${del === 1 ? '' : 's'} removed`);
  }
  return parts.length ? parts.join(', ') : 'No change to its contents';
}
