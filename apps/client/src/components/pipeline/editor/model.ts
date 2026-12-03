/**
 * The pipeline file as the editor sees it. The YAML text is the one source of
 * truth: the Visual view reads its steps from it and writes every change back
 * through the yaml Document API, so comments, key order and formatting
 * elsewhere in the file survive an edit made in a form.
 */
import { isMap, isSeq, parseDocument, Scalar, YAMLMap } from 'yaml';
import type { Document } from 'yaml';

/** One problem, as the server reports it (POST /config/validate). A warning still saves. */
export interface Problem { line: number | null; message: string; severity?: 'warning'; path?: (string | number)[] }

export interface StepView {
  index: number;
  name: string;
  run?: string;
  type?: string;
  shell?: string;
  cwd?: string;
  continueOnError: boolean;
  description?: string;
  env: [string, string][];
  /** Substeps (`steps:` inside the step), edited in YAML. */
  children: number;
  /** First and last line of the step in the file, from 1. */
  line: number | null;
  endLine: number | null;
}

export interface Settings { appName: string; description: string; version: string; environment: string; requireConfirmation: boolean }

export interface Parsed { ok: boolean; steps: StepView[]; settings: Settings }

const str = (v: unknown) => (v == null ? undefined : String(v));
/** Everything after the first document separator, which the editor leaves alone. */
const split = (text: string) => {
  const i = text.indexOf('\n---');
  return i < 0 ? [text, ''] : [text.slice(0, i), text.slice(i)];
};

export function parse(text: string): Parsed {
  const empty: Parsed = { ok: false, steps: [], settings: { appName: '', description: '', version: '', environment: '', requireConfirmation: false } };
  try {
    const [first] = split(text);
    const doc = parseDocument(first);
    if (doc.errors.length) return empty;
    const js = (doc.toJS() ?? {}) as Record<string, unknown>;
    const lineAt = (o?: number) => (o == null ? null : first.slice(0, o).split('\n').length);
    const seq = doc.get('steps', true);
    const steps: StepView[] = isSeq(seq)
      ? seq.items.map((node, index) => {
        const s = ((node as { toJSON?: () => unknown }).toJSON?.() ?? {}) as Record<string, unknown>;
        const range = (node as { range?: number[] }).range;
        const env = s.env && typeof s.env === 'object' && !Array.isArray(s.env) ? Object.entries(s.env as Record<string, unknown>).map(([k, v]) => [k, String(v ?? '')] as [string, string]) : [];
        // The last line with something on it, not the blank line before the next step.
        const end = range ? lineAt(first.slice(0, range[1]).trimEnd().length) : null;
        return {
          index, name: String(s.name ?? '(no name)'), run: str(s.run), type: str(s.type), shell: str(s.shell), cwd: str(s.cwd),
          continueOnError: !!s.continueOnError, description: str(s.description), env,
          children: Array.isArray(s.steps) ? s.steps.length : 0, line: lineAt(range?.[0]), endLine: end,
        };
      })
      : [];
    return {
      ok: true,
      steps,
      settings: {
        appName: String(js.appName ?? ''), description: String(js.description ?? ''), version: String(js.version ?? ''),
        environment: String(js.environment ?? ''), requireConfirmation: !!js.requireConfirmation,
      },
    };
  } catch { return empty; }
}

/** Change the file through its Document, or null when it does not parse. */
export function edit(text: string, fn: (doc: Document.Parsed) => void): string | null {
  const [first, rest] = split(text);
  const doc = parseDocument(first);
  if (doc.errors.length) return null;
  fn(doc);
  return doc.toString({ lineWidth: 0 }).replace(/\n$/, '') + (rest || (text.endsWith('\n') ? '\n' : ''));
}

/** A value as it should be written: several lines as a block (`run: |`), so a script stays readable. */
function scalar(v: string) {
  const s = new Scalar(v);
  if (v.includes('\n')) s.type = Scalar.BLOCK_LITERAL;
  return s;
}

const stepsOf = (doc: Document.Parsed) => {
  let seq = doc.get('steps', true);
  if (!isSeq(seq)) { doc.set('steps', doc.createNode([])); seq = doc.get('steps', true); }
  return seq as unknown as { items: unknown[] };
};

/** Set a field of one step; undefined, '' or false takes it out. */
export function setStepField(text: string, i: number, key: string, value: string | boolean | Record<string, string> | undefined): string | null {
  return edit(text, (doc) => {
    const node = doc.getIn(['steps', i], true);
    if (!isMap(node)) return;
    if (value === undefined || value === '' || value === false || (typeof value === 'object' && Object.keys(value).length === 0)) { node.delete(key); return; }
    if (typeof value === 'string') node.set(key, scalar(value));
    else if (typeof value === 'boolean') node.set(key, value);
    else {
      // Keep a map written on one line ({ A: "1" }) on one line.
      const was = node.get(key, true);
      const m = doc.createNode(value) as YAMLMap;
      if (isMap(was) && was.flow) m.flow = true;
      node.set(key, m);
    }
  });
}

/** Set a top-level field (appName, environment, …); undefined, '' or false takes it out. */
export function setRootField(text: string, key: string, value: string | boolean | undefined): string | null {
  return edit(text, (doc) => {
    if (value === undefined || value === '' || value === false) doc.delete(key);
    else doc.set(key, typeof value === 'string' ? scalar(value) : value);
  });
}

/** Take out a field anywhere (the fix for a field that does nothing). */
export function deletePath(text: string, path: (string | number)[]): string | null {
  return edit(text, (doc) => { doc.deleteIn(path); });
}

export function addStep(text: string, step: Record<string, unknown>, at?: number): string | null {
  return edit(text, (doc) => {
    const seq = stepsOf(doc);
    const node = doc.createNode(step);
    if (at == null || at >= seq.items.length) seq.items.push(node);
    else seq.items.splice(at, 0, node);
  });
}

export function moveStep(text: string, from: number, to: number): string | null {
  return edit(text, (doc) => {
    const seq = stepsOf(doc);
    if (from === to || from < 0 || to < 0 || from >= seq.items.length || to >= seq.items.length) return;
    const [n] = seq.items.splice(from, 1);
    seq.items.splice(to, 0, n);
  });
}

export function removeStep(text: string, i: number): string | null {
  return edit(text, (doc) => { stepsOf(doc).items.splice(i, 1); });
}

export function duplicateStep(text: string, i: number): string | null {
  return edit(text, (doc) => {
    const seq = stepsOf(doc);
    const node = seq.items[i] as { clone?: () => unknown } | undefined;
    if (!node?.clone) return;
    const copy = node.clone() as YAMLMap;
    const name = copy.get('name');
    if (name != null) copy.set('name', `${String(name)} (copy)`);
    seq.items.splice(i + 1, 0, copy);
  });
}

/** Same file, tidied by the yaml library: indentation and quoting, comments kept. */
export function format(text: string): string | null {
  return edit(text, () => {});
}

/** The problems inside one step's lines. */
export const problemsIn = (s: StepView, problems: Problem[]) =>
  problems.filter((p) => p.line != null && s.line != null && s.endLine != null && p.line >= s.line && p.line <= s.endLine);

/** The field a "does nothing" warning is about, when taking it out is the fix. */
export const removable = (p: Problem) => {
  const k = p.path?.[p.path.length - 1];
  return p.severity === 'warning' && typeof k === 'string' && k !== 'cwd' ? k : null;
};

/** How many things differ from the saved file: header fields and steps, or lines when it does not parse. */
export function countChanges(saved: string, text: string): number {
  if (saved === text) return 0;
  const a = parse(saved), b = parse(text);
  if (!a.ok || !b.ok) {
    const x = saved.split('\n'), y = text.split('\n');
    let n = 0;
    for (let i = 0; i < Math.max(x.length, y.length); i++) if (x[i] !== y[i]) n++;
    return Math.max(1, n);
  }
  let n = 0;
  for (const k of Object.keys(a.settings) as (keyof Settings)[]) if (a.settings[k] !== b.settings[k]) n++;
  const key = (s: StepView) => JSON.stringify({ ...s, index: 0, line: 0, endLine: 0 });
  for (let i = 0; i < Math.max(a.steps.length, b.steps.length); i++) {
    if (!a.steps[i] || !b.steps[i] || key(a.steps[i]) !== key(b.steps[i])) n++;
  }
  // Only comments or spacing moved.
  return Math.max(1, n);
}
