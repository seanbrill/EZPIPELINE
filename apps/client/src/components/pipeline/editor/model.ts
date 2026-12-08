/**
 * The pipeline file as the editor sees it. The YAML text is the one source of
 * truth: the Visual view reads its steps from it and writes every change back
 * through the yaml Document API, so comments, key order and formatting
 * elsewhere in the file survive an edit made in a form.
 *
 * A step is found by its path in the file (2.2.0, f188): ['steps', 4] is the
 * fifth step, ['steps', 4, 'steps', 1] its second substep, and
 * ['steps', 5, 'cases', 'Drop only', 0] the first step of a switch's path.
 * Every change takes a path, so substeps and paths edit at any depth.
 */
import { isMap, isScalar, isSeq, parseDocument, Scalar, YAMLMap, YAMLSeq } from 'yaml';
import type { Document, Pair } from 'yaml';

/** One problem, as the server reports it (POST /config/validate). A warning still saves. */
export interface Problem { line: number | null; message: string; severity?: 'warning'; path?: (string | number)[] }

export type NodePath = (string | number)[];

export interface ChoiceOption { label: string; stop: boolean }

export interface StepView {
  /** Its place in its own list. */
  index: number;
  /** Where it is in the file. */
  path: NodePath;
  /** "5", "5.2", "6.a1" (the first step of a switch's first path). */
  label: string;
  /** 0 for a top-level step. */
  depth: number;
  name: string;
  run?: string;
  type?: string;
  shell?: string;
  cwd?: string;
  continueOnError: boolean;
  description?: string;
  env: [string, string][];
  /** How many substeps (`steps:` inside the step). */
  children: number;
  substeps: StepView[];
  /** confirm */
  phrase?: string;
  /** choice */
  question?: string;
  options?: ChoiceOption[];
  id?: string;
  /** switch */
  value?: string;
  paths?: Array<{ when: string; steps: StepView[] }>;
  otherwise?: 'stop' | 'continue' | StepView[];
  /** action: how many things it does. */
  actions?: number;
  /** action: the run does it when it gets there, as well as on a press (2.4.5, f206). */
  auto?: boolean;
  /** First and last line of the step in the file, from 1. */
  line: number | null;
  endLine: number | null;
}

export interface Repository { url: string; branch: string }
export interface Safety { startedBy: boolean; verify: Array<'authenticator' | 'passkey'>; typeToConfirm: string }

export interface Settings {
  appName: string; description: string; version: string; environment: string; requireConfirmation: boolean;
  /** What "are you sure?" says (f194): `confirmMessage` under `requireConfirmation`. */
  confirmMessage: string;
  repository: Repository; safety: Safety;
}

export interface Parsed { ok: boolean; steps: StepView[]; settings: Settings }

/** Steps that wait for a person, decide, or wait to be pressed: never inside another step. */
export const TOP_ONLY = new Set(['approval', 'confirm', 'choice', 'mfa', 'passkey', 'switch', 'action']);

const str = (v: unknown) => (v == null ? undefined : String(v));
/** Everything after the first document separator, which the editor leaves alone. */
const split = (text: string) => {
  const i = text.indexOf('\n---');
  return i < 0 ? [text, ''] : [text.slice(0, i), text.slice(i)];
};
const letter = (i: number) => String.fromCharCode(97 + (i % 26)) + (i >= 26 ? String(Math.floor(i / 26)) : '');

export const sameText = (a: unknown) => String(a ?? '').trim().replace(/\s+/g, ' ').toLocaleLowerCase();

/** A choice's id as the server makes it: given, or the name in lower-case-with-dashes. */
export const choiceId = (s: { id?: string; name: string }) =>
  s.id?.trim() || s.name.toLowerCase().normalize('NFKD').replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-+|-+$/g, '');

export function optionsOf(v: unknown): ChoiceOption[] {
  if (!Array.isArray(v)) return [];
  return v.map((o) => (o && typeof o === 'object' ? { label: String((o as { label?: unknown }).label ?? ''), stop: !!(o as { stop?: unknown }).stop } : { label: String(o ?? ''), stop: false }))
    .filter((o) => o.label);
}

const emptySettings = (): Settings => ({
  appName: '', description: '', version: '', environment: '', requireConfirmation: false, confirmMessage: '',
  repository: { url: '', branch: '' }, safety: { startedBy: false, verify: [], typeToConfirm: '' },
});

export function parse(text: string): Parsed {
  const empty: Parsed = { ok: false, steps: [], settings: emptySettings() };
  try {
    const [first] = split(text);
    const doc = parseDocument(first);
    if (doc.errors.length) return empty;
    const js = (doc.toJS() ?? {}) as Record<string, unknown>;
    const lineAt = (o?: number) => (o == null ? null : first.slice(0, o).split('\n').length);

    const view = (node: unknown, index: number, path: NodePath, label: string, depth: number): StepView => {
      const s = ((node as { toJSON?: () => unknown })?.toJSON?.() ?? {}) as Record<string, unknown>;
      const range = (node as { range?: number[] }).range;
      const env = s.env && typeof s.env === 'object' && !Array.isArray(s.env) ? Object.entries(s.env as Record<string, unknown>).map(([k, v]) => [k, String(v ?? '')] as [string, string]) : [];
      // The last line with something on it, not the blank line before the next step.
      const end = range ? lineAt(first.slice(0, range[1]).trimEnd().length) : null;
      const list = (key: NodePath, prefix: string) => {
        const seq = isMap(node) ? node.getIn(key, true) : null;
        return isSeq(seq) ? seq.items.map((n, i) => view(n, i, [...path, ...key, i], `${prefix}${i + 1}`, depth + 1)) : [];
      };
      const out: StepView = {
        index, path, label, depth,
        name: String(s.name ?? '(no name)'), run: str(s.run), type: str(s.type), shell: str(s.shell), cwd: str(s.cwd),
        continueOnError: !!s.continueOnError, description: str(s.description), env,
        children: Array.isArray(s.steps) ? s.steps.length : 0,
        substeps: list(['steps'], `${label}.`),
        line: lineAt(range?.[0]), endLine: end,
      };
      if (s.type === 'confirm') out.phrase = str(s.phrase);
      if (s.type === 'choice') { out.question = str(s.question); out.options = optionsOf(s.options); out.id = str(s.id); }
      if (s.type === 'action') { out.actions = Array.isArray(s.actions) ? s.actions.length : 0; out.auto = s.auto === true; }
      if (s.type === 'switch') {
        out.value = str(s.value);
        const cases = isMap(node) ? node.get('cases', true) : null;
        out.paths = isMap(cases)
          ? cases.items.map((p, i) => {
            const when = String(isScalar(p.key) ? p.key.value : p.key);
            return { when, steps: isSeq(p.value) ? p.value.items.map((n, j) => view(n, j, [...path, 'cases', when, j], `${label}.${letter(i)}${j + 1}`, depth + 1)) : [] };
          })
          : [];
        out.otherwise = Array.isArray(s.otherwise) ? list(['otherwise'], `${label}.o`) : s.otherwise === 'continue' ? 'continue' : 'stop';
      }
      return out;
    };

    const seq = doc.get('steps', true);
    const steps: StepView[] = isSeq(seq) ? seq.items.map((node, i) => view(node, i, ['steps', i], String(i + 1), 0)) : [];
    const repo = js.repository;
    const r = typeof repo === 'string' ? { url: repo } : repo && typeof repo === 'object' ? repo as Record<string, unknown> : {};
    const sf = js.safety && typeof js.safety === 'object' ? js.safety as Record<string, unknown> : {};
    const verify = (Array.isArray(sf.verify) ? sf.verify : typeof sf.verify === 'string' ? [sf.verify] : [])
      .map((x) => (x === 'mfa' ? 'authenticator' : x)).filter((x): x is 'authenticator' | 'passkey' => x === 'authenticator' || x === 'passkey');
    return {
      ok: true,
      steps,
      settings: {
        appName: String(js.appName ?? ''), description: String(js.description ?? ''), version: String(js.version ?? ''),
        environment: String(js.environment ?? ''), requireConfirmation: !!js.requireConfirmation,
        confirmMessage: typeof js.confirmMessage === 'string' ? js.confirmMessage : '',
        repository: { url: String(r.url ?? ''), branch: String(r.branch ?? '') },
        safety: { startedBy: sf.startedBy === 'person', verify: [...new Set(verify)], typeToConfirm: typeof sf.typeToConfirm === 'string' ? sf.typeToConfirm : '' },
      },
    };
  } catch { return empty; }
}

/** Every step, depth first, in the order they read. */
export function flatten(steps: StepView[]): StepView[] {
  const out: StepView[] = [];
  const walk = (list: StepView[]) => {
    for (const s of list) {
      out.push(s);
      walk(s.substeps);
      for (const p of s.paths ?? []) walk(p.steps);
      if (Array.isArray(s.otherwise)) walk(s.otherwise);
    }
  };
  walk(steps);
  return out;
}

export const keyOf = (p: NodePath) => JSON.stringify(p);
export const findStep = (steps: StepView[], path: NodePath | null) => (path ? flatten(steps).find((s) => keyOf(s.path) === keyOf(path)) : undefined);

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

const blank = (v: unknown) => v === undefined || v === '' || v === false || v === null
  || (Array.isArray(v) && v.length === 0) || (typeof v === 'object' && v !== null && !Array.isArray(v) && Object.keys(v).length === 0);

/** Write one value: a string (a block when it has lines), a flag, or a list or map (kept on one line if it was). */
function put(doc: Document.Parsed, node: YAMLMap, key: string, value: unknown) {
  if (blank(value)) { node.delete(key); return; }
  if (typeof value === 'string') node.set(key, scalar(value));
  else if (typeof value === 'boolean' || typeof value === 'number') node.set(key, value);
  else {
    const was = node.get(key, true);
    const m = doc.createNode(value) as YAMLMap | YAMLSeq;
    if ((isMap(was) || isSeq(was)) && was.flow) m.flow = true;
    node.set(key, m);
  }
}

/** Set a field of the step at `path`; undefined, '', false or empty takes it out. */
export function setField(text: string, path: NodePath, key: string, value: unknown): string | null {
  return edit(text, (doc) => {
    const node = doc.getIn(path, true);
    if (isMap(node)) put(doc, node, key, value);
  });
}

/** Set a top-level field (appName, environment, …); undefined, '' or false takes it out. */
export function setRootField(text: string, key: string, value: unknown): string | null {
  return edit(text, (doc) => {
    if (blank(value)) doc.delete(key);
    else if (isMap(doc.contents)) put(doc, doc.contents, key, value);
  });
}

/**
 * "Are you sure?" and the words it asks with (f194). The message sits right under
 * requireConfirmation, and goes when it does: on its own it would ask nothing.
 */
export function setConfirmation(text: string, on: boolean, message?: string): string | null {
  return edit(text, (doc) => {
    if (!isMap(doc.contents)) return;
    const root = doc.contents as YAMLMap;
    if (!on) { root.delete('requireConfirmation'); root.delete('confirmMessage'); return; }
    root.set('requireConfirmation', true);
    if (message === undefined) return;
    if (!message.trim()) { root.delete('confirmMessage'); return; }
    if (root.has('confirmMessage')) { root.set('confirmMessage', scalar(message)); return; }
    const at = root.items.findIndex((it) => isScalar(it.key) && it.key.value === 'requireConfirmation');
    root.items.splice(at + 1, 0, doc.createPair('confirmMessage', scalar(message)) as Pair);
  });
}

/** Set a field inside a top-level map (`repository.url`, `safety.verify`); an empty map goes. */
export function setRootSub(text: string, key: string, sub: string, value: unknown): string | null {
  return edit(text, (doc) => {
    let m = doc.get(key, true);
    if (!isMap(m)) {
      if (blank(value)) return;
      // `repository: git@…` (a bare address) becomes a map once it has more than its address.
      const was = isScalar(m) ? m.value : undefined;
      doc.set(key, doc.createNode(was && key === 'repository' ? { url: String(was) } : {}));
      m = doc.get(key, true);
    }
    if (!isMap(m)) return;
    put(doc, m, sub, value);
    if (m.items.length === 0) doc.delete(key);
  });
}

/** Take out a field anywhere (the fix for a field that does nothing). */
export function deletePath(text: string, path: NodePath): string | null {
  return edit(text, (doc) => { doc.deleteIn(path); });
}

/** The list a path sits in, and its place there. */
const parentOf = (path: NodePath) => ({ list: path.slice(0, -1), at: path[path.length - 1] as number });

function seqAt(doc: Document.Parsed, list: NodePath, create: boolean): YAMLSeq | null {
  let seq = doc.getIn(list, true);
  if (!isSeq(seq) && create) { doc.setIn(list, doc.createNode([])); seq = doc.getIn(list, true); }
  return isSeq(seq) ? seq : null;
}

/** A step's own `steps:` emptied goes, so it does not read as "no command and no substeps". */
function tidyList(doc: Document.Parsed, list: NodePath) {
  const seq = doc.getIn(list, true);
  if (list.length > 1 && list[list.length - 1] === 'steps' && isSeq(seq) && seq.items.length === 0) doc.deleteIn(list);
}

/** Put a new step into a list (['steps'], a step's ['steps', 4, 'steps'], a path's ['steps', 5, 'cases', 'x']). */
export function insertStep(text: string, list: NodePath, step: Record<string, unknown>, at?: number): string | null {
  return edit(text, (doc) => {
    const seq = seqAt(doc, list, true);
    if (!seq) return;
    const node = doc.createNode(step);
    if (at == null || at >= seq.items.length) seq.items.push(node);
    else seq.items.splice(Math.max(0, at), 0, node);
  });
}

/** For the top-level list only (the old signature, kept for the editor host). */
export const addStep = (text: string, step: Record<string, unknown>, at?: number) => insertStep(text, ['steps'], step, at);

/**
 * A substep into a step. A step that has a command gets substeps instead: its command
 * becomes the first of them, so nothing it did is lost.
 */
export function addSubstep(text: string, parent: NodePath, step: Record<string, unknown>): string | null {
  return edit(text, (doc) => {
    const node = doc.getIn(parent, true);
    if (!isMap(node)) return;
    const run = node.get('run', true);
    if (run != null && !isSeq(node.get('steps', true))) {
      const first = new YAMLMap();
      first.set('name', node.get('name') ?? 'Its command');
      first.set('run', run);
      node.delete('run');
      const list = new YAMLSeq();
      list.items.push(first);
      node.set('steps', list);
    }
    const seq = seqAt(doc, [...parent, 'steps'], true);
    seq?.items.push(doc.createNode(step));
  });
}

/** Move a step to another place, in its own list or into another (nesting it, or taking it out). */
export function moveStepTo(text: string, from: NodePath, toList: NodePath, toAt: number): string | null {
  // Never into itself.
  if (toList.length >= from.length && keyOf(toList.slice(0, from.length)) === keyOf(from)) return null;
  return edit(text, (doc) => {
    const { list, at } = parentOf(from);
    const src = seqAt(doc, list, false);
    if (!src || !src.items[at]) return;
    const node = src.items[at];
    const same = keyOf(list) === keyOf(toList);
    // The target list's own path changes when an earlier item of a list it is inside moves out.
    let target = toList;
    if (!same && toList.length > list.length && keyOf(toList.slice(0, list.length)) === keyOf(list)) {
      const i = toList[list.length] as number;
      if (typeof i === 'number' && i > at) target = [...list, i - 1, ...toList.slice(list.length + 1)];
    }
    src.items.splice(at, 1);
    const dst = seqAt(doc, target, true);
    if (!dst) { src.items.splice(at, 0, node); return; }
    const where = same && toAt > at ? toAt - 1 : toAt;
    dst.items.splice(Math.min(Math.max(0, where), dst.items.length), 0, node);
    if (!same) tidyList(doc, list);
  });
}

export function removeStepAt(text: string, path: NodePath): string | null {
  return edit(text, (doc) => {
    const { list, at } = parentOf(path);
    const seq = seqAt(doc, list, false);
    if (!seq) return;
    seq.items.splice(at, 1);
    tidyList(doc, list);
  });
}

export function duplicateStepAt(text: string, path: NodePath): string | null {
  return edit(text, (doc) => {
    const { list, at } = parentOf(path);
    const seq = seqAt(doc, list, false);
    const node = seq?.items[at] as { clone?: () => unknown } | undefined;
    if (!seq || !node?.clone) return;
    const copy = node.clone() as YAMLMap;
    const name = copy.get('name');
    if (name != null) copy.set('name', `${String(name)} (copy)`);
    // A choice's copy answers under its own id.
    if (copy.get('type') === 'choice' && copy.get('id') != null) copy.set('id', `${String(copy.get('id'))}-copy`);
    seq.items.splice(at + 1, 0, copy);
  });
}

// ── A switch's paths ─────────────────────────────────────────────────────────

function casesMap(doc: Document.Parsed, sw: NodePath): YAMLMap | null {
  const node = doc.getIn(sw, true);
  if (!isMap(node)) return null;
  let m = node.get('cases', true);
  if (!isMap(m)) { node.set('cases', doc.createNode({})); m = node.get('cases', true); }
  return isMap(m) ? m : null;
}
const pairKey = (p: Pair) => String(isScalar(p.key) ? p.key.value : p.key);

export function addPath(text: string, sw: NodePath, when: string, steps: Record<string, unknown>[] = []): string | null {
  return edit(text, (doc) => {
    const m = casesMap(doc, sw);
    if (!m || m.items.some((p) => pairKey(p) === when)) return;
    m.set(when, doc.createNode(steps));
  });
}

/** Rename a path, keeping its place and its steps. */
export function renamePath(text: string, sw: NodePath, from: string, to: string): string | null {
  return edit(text, (doc) => {
    const m = casesMap(doc, sw);
    const pair = m?.items.find((p) => pairKey(p) === from);
    if (!m || !pair || from === to || m.items.some((p) => pairKey(p) === to)) return;
    pair.key = doc.createNode(to);
  });
}

export function removePath(text: string, sw: NodePath, when: string): string | null {
  return edit(text, (doc) => {
    const m = casesMap(doc, sw);
    if (!m) return;
    m.items = m.items.filter((p) => pairKey(p) !== when);
  });
}

/** Otherwise: stop the run, go on, or run steps of its own. */
export function setOtherwise(text: string, sw: NodePath, mode: 'stop' | 'continue' | 'steps'): string | null {
  return edit(text, (doc) => {
    const node = doc.getIn(sw, true);
    if (!isMap(node)) return;
    if (mode === 'stop') node.delete('otherwise');
    else if (mode === 'continue') node.set('otherwise', 'continue');
    else if (!isSeq(node.get('otherwise', true))) node.set('otherwise', doc.createNode([{ name: 'Step', run: 'echo "otherwise"' }]));
  });
}

/** Same file, tidied by the yaml library: indentation and quoting, comments kept. */
export function format(text: string): string | null {
  return edit(text, () => {});
}

/** The problems inside one step's lines (a substep's are its parent's too). */
export const problemsIn = (s: Pick<StepView, 'line' | 'endLine'>, problems: Problem[]) =>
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
  for (const k of Object.keys(a.settings) as (keyof Settings)[]) if (JSON.stringify(a.settings[k]) !== JSON.stringify(b.settings[k])) n++;
  // A step counts once, however deep the change in it.
  const strip = (s: StepView): unknown => ({ ...s, index: 0, line: 0, endLine: 0, path: 0, substeps: s.substeps.map(strip),
    paths: s.paths?.map((p) => ({ when: p.when, steps: p.steps.map(strip) })), otherwise: Array.isArray(s.otherwise) ? s.otherwise.map(strip) : s.otherwise });
  const key = (s: StepView) => JSON.stringify(strip(s));
  for (let i = 0; i < Math.max(a.steps.length, b.steps.length); i++) {
    if (!a.steps[i] || !b.steps[i] || key(a.steps[i]) !== key(b.steps[i])) n++;
  }
  // Only comments or spacing moved.
  return Math.max(1, n);
}
