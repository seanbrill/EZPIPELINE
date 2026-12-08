/**
 * The Visual view of the Steps editor (design R5b f161; 2.2.0 f188).
 *
 * On top, the pipeline's settings. Under them, its steps: one compact row each (number, kind,
 * name, and a description only when it has one), substeps under their step as deep as they go,
 * a switch's paths under the switch. Add lists every kind; drag a row to reorder it, or onto
 * "Add a substep" to nest it. On the right, the selected step as a form for its kind.
 *
 * Every change is written into the YAML as it is made (model.ts), so the other view and Save
 * always see one file. A problem in a step is shown at the top of its form, with the fix when
 * there is one.
 */
import { useRef, useState } from 'react';
import type { DragEvent, ReactNode, Ref } from 'react';
import { ChevronDown, CircleX, Copy, FileCode2, Folder, GripVertical, MoreHorizontal, Plus, Split, Trash2, TriangleAlert, X } from 'lucide-react';
import { Button, IconButton } from '../../ui/Button';
import { Field, Input, Select } from '../../ui/Field';
import { Menu } from '../../ui/Menu';
import type { MenuEntry } from '../../ui/Menu';
import { Segmented } from '../../ui/Tabs';
import { Checkbox, Switch } from '../../ui/Toggle';
import { cx } from '../../ui/cx';
import type { NodePath, Parsed, Problem, StepView } from './model';
import {
  TOP_ONLY, addPath, addSubstep, choiceId, deletePath, duplicateStepAt, findStep, flatten, insertStep, keyOf, moveStepTo,
  parse, problemsIn, removable, removePath, removeStepAt, renamePath, sameText, setField, setOtherwise,
} from './model';
import { KINDS, kindOf } from './kinds';
import type { KindId } from './kinds';
import { KindIcon } from './KindIcon';
import { SettingsCard } from './SettingsCard';
import { VariablePicker } from './VariablePicker';
import { typeInto } from './YamlPane';

export type Selection = NodePath | null;

const SHELLS = ['/bin/bash', '/bin/sh', '/bin/zsh', 'pwsh'];
const KEY_OK = /^[A-Za-z_][A-Za-z0-9_]*$/;
const ANSWER = /^\s*\$\{\{\s*steps\.([^.\s]+)\.answer\s*\}\}\s*$/;

interface Props {
  text: string;
  parsed: Parsed;
  problems: Problem[];
  readOnly: boolean;
  pipelineId: string;
  selected: Selection;
  onSelect: (s: Selection) => void;
  /** A new version of the file (null: the change could not be made, the file does not parse). */
  onChange: (next: string | null) => void;
  /** Open the YAML view at a line. */
  onOpenYaml: (line: number | null) => void;
}

/** Where a dragged row would land: before a row, or at the end of a list. */
interface Drop { list: NodePath; at: number }

const listOf = (p: NodePath) => p.slice(0, -1);
/** Where a step lands after moveStepTo, the same arithmetic. */
function movedTo(from: NodePath, toList: NodePath, toAt: number): NodePath {
  const list = listOf(from), at = from[from.length - 1] as number;
  if (keyOf(list) === keyOf(toList)) return [...toList, toAt > at ? toAt - 1 : toAt];
  let target = toList;
  if (toList.length > list.length && keyOf(toList.slice(0, list.length)) === keyOf(list)) {
    const i = toList[list.length] as number;
    if (typeof i === 'number' && i > at) target = [...list, i - 1, ...toList.slice(list.length + 1)];
  }
  // Leaving a list can shift the path of the list landed in when that one comes after it… only
  // within the same parent list, handled above.
  return [...target, toAt];
}

export function VisualPane({ text, parsed, problems, readOnly, pipelineId, selected, onSelect, onChange, onOpenYaml }: Props) {
  const [drag, setDrag] = useState<{ from: NodePath; type?: string } | null>(null);
  const [drop, setDrop] = useState<Drop | null>(null);
  const [folded, setFolded] = useState<Set<string>>(new Set());

  if (!parsed.ok) {
    return (
      <div className="grid place-items-center rounded-card border border-line bg-surface p-10 text-center">
        <div className="max-w-[420px]">
          <CircleX className="mx-auto mb-3 size-6 text-fail" />
          <p className="text-[14px] font-medium">The file does not read as YAML right now</p>
          <p className="mt-1 text-[13px] text-fg-3">The steps show again once it does. The problem is marked on its line in the YAML view.</p>
          <Button className="mt-4" onClick={() => onOpenYaml(problems[0]?.line ?? null)}>Open the YAML</Button>
        </div>
      </div>
    );
  }

  const { steps } = parsed;
  const all = flatten(steps);
  const sel = findStep(steps, selected) ?? steps[0];
  const topIndex = (s?: StepView) => (s ? (s.path[1] as number) : steps.length - 1);

  /** Apply a change and select what it made. */
  const apply = (next: string | null, select?: (p: Parsed) => NodePath | undefined) => {
    if (next == null) return;
    onChange(next);
    if (select) { const p = select(parse(next)); if (p) onSelect(p); }
  };

  const add = (kind: KindId) => {
    const name = (base: string) => { let n = base, i = 2; while (all.some((s) => s.name === n)) n = `${base} ${i++}`; return n; };
    if (kind === 'substep') {
      if (!sel) return;
      if (sel.type === 'switch') {
        const first = sel.paths?.[0];
        if (first) apply(insertStep(text, [...sel.path, 'cases', first.when], { name: name('Step'), run: 'echo "hello"' }), (p) => findStep(p.steps, sel.path)?.paths?.[0]?.steps.at(-1)?.path);
        else apply(addPath(text, sel.path, 'value', [{ name: name('Step'), run: 'echo "hello"' }]), (p) => findStep(p.steps, sel.path)?.paths?.[0]?.steps[0]?.path);
        return;
      }
      apply(addSubstep(text, sel.path, { name: name('Substep'), run: 'echo "hello"' }), (p) => findStep(p.steps, sel.path)?.substeps.at(-1)?.path);
      return;
    }
    if (kind === 'step') {
      // After the selected step, in its own list (a substep's, a path's), or at the end.
      if (sel && !TOP_ONLY.has(sel.type ?? '')) {
        const list = listOf(sel.path);
        apply(insertStep(text, list, { name: name(`Step ${steps.length + 1}`), run: 'echo "hello"' }, sel.index + 1), () => [...list, sel.index + 1]);
      } else {
        const at = sel ? topIndex(sel) + 1 : steps.length;
        apply(insertStep(text, ['steps'], { name: name(`Step ${steps.length + 1}`), run: 'echo "hello"' }, at), () => ['steps', at]);
      }
      return;
    }
    // Gates, switches and actions stay at the top level: after the selected step's top-level step.
    const at = sel ? topIndex(sel) + 1 : steps.length;
    const above = steps.slice(0, at).filter((s) => s.type === 'choice').at(-1);
    const made: Record<string, unknown> = (() => {
      switch (kind) {
        case 'approval': return { name: name('Approve'), type: 'approval' };
        case 'confirm': return { name: name('Type to go on'), type: 'confirm' };
        case 'choice': return { name: name('Are you sure?'), type: 'choice', question: 'Go on?', options: ['Yes', { label: 'Abort', stop: true }] };
        case 'mfa': return { name: name('Verify it’s you'), type: 'mfa' };
        case 'passkey': return { name: name('Passkey'), type: 'passkey' };
        case 'action': return { name: name('Roll back'), type: 'action', confirm: true, actions: [{ do: 'shell', run: 'echo "pressed"' }] };
        default: {
          // A switch decides on the choice just above it, with a path per option that goes on.
          const opts = (above?.options ?? []).filter((o) => !o.stop).map((o) => o.label);
          return above && opts.length
            ? { name: name('Which way'), type: 'switch', value: `\${{ steps.${choiceId(above)}.answer }}`, cases: Object.fromEntries(opts.map((o) => [o, [{ name: o, run: `echo "${o.replace(/"/g, '')}"` }]])) }
            : { name: name('Which way'), type: 'switch', value: '${{ TARGET }}', cases: { staging: [{ name: 'Deploy to staging', run: 'echo "staging"' }] } };
        }
      }
    })();
    apply(insertStep(text, ['steps'], made, at), () => ['steps', at]);
  };

  const addItems: MenuEntry[] = [];
  let group = '';
  for (const k of KINDS) {
    if (k.group !== group) { addItems.push({ heading: k.group }); group = k.group; }
    const subOk = !!sel && (!TOP_ONLY.has(sel.type ?? '') || sel.type === 'switch');
    addItems.push({
      label: k.label, text: k.label, icon: <KindIcon kind={k} size={26} />,
      description: k.id === 'substep' ? (subOk ? `Inside ${sel!.name}${sel!.type === 'switch' ? ', on its first path' : ''}` : 'Select a step to put it in') : k.hint,
      disabled: k.id === 'substep' && !subOk,
      onSelect: () => add(k.id),
    });
  }

  // Drag: a row lands before another, or at the end of a list (onto its "Add" row).
  const canLand = (list: NodePath) => !!drag && (!TOP_ONLY.has(drag.type ?? '') || keyOf(list) === keyOf(['steps']))
    && !(list.length >= drag.from.length && keyOf(list.slice(0, drag.from.length)) === keyOf(drag.from));
  const over = (e: DragEvent, d: Drop) => {
    if (!canLand(d.list)) return;
    e.preventDefault();
    if (!drop || keyOf(drop.list) !== keyOf(d.list) || drop.at !== d.at) setDrop(d);
  };
  const land = (e: DragEvent) => {
    e.preventDefault();
    if (drag && drop) {
      const next = moveStepTo(text, drag.from, drop.list, drop.at);
      if (next != null) { onChange(next); onSelect(movedTo(drag.from, drop.list, drop.at)); }
    }
    setDrag(null); setDrop(null);
  };

  const ctx: TreeCtx = {
    sel, problems, readOnly, drag, drop, folded,
    onSelect: (p) => onSelect(p),
    onFold: (k) => setFolded((f) => { const n = new Set(f); if (n.has(k)) n.delete(k); else n.add(k); return n; }),
    onDragStart: (s) => setDrag({ from: s.path, type: s.type }),
    onDragEnd: () => { setDrag(null); setDrop(null); },
    over, land,
    onMove: (s, d, len) => {
      const list = listOf(s.path);
      const to = s.index + d;
      if (to < 0 || to >= len) return;
      const next = moveStepTo(text, s.path, list, d > 0 ? to + 1 : to);
      if (next != null) { onChange(next); onSelect([...list, to]); }
    },
    onAddIn: (list, step) => apply(insertStep(text, list, step), (p) => {
      const parent = findStep(p.steps, list.slice(0, list[list.length - 2] === 'cases' ? -2 : -1));
      if (!parent) return undefined;
      if (list[list.length - 2] === 'cases') return parent.paths?.find((x) => x.when === list[list.length - 1])?.steps.at(-1)?.path;
      if (list[list.length - 1] === 'otherwise' && Array.isArray(parent.otherwise)) return parent.otherwise.at(-1)?.path;
      return parent.substeps.at(-1)?.path;
    }),
  };

  return (
    <div className="flex flex-col gap-4">
      <SettingsCard text={text} parsed={parsed} readOnly={readOnly} pipelineId={pipelineId} onChange={onChange} />
      <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
        <section aria-label="Steps" className="min-w-0">
          <div className="mb-2.5 flex items-center gap-3 px-1">
            <span className="font-mono text-[10.5px] uppercase tracking-[0.1em] text-fg-3">Steps · {steps.length}</span>
            <span className="flex-1" />
            {!readOnly && all.length > 1 && <span className="text-[12px] text-fg-3 max-sm:hidden">drag to reorder or nest</span>}
            {!readOnly && (
              <Menu align="end" width={340} title="Add" items={addItems}
                trigger={<Button size="sm" variant="primary" icon={<Plus className="size-4" />} iconRight={<ChevronDown className="size-3.5" />}>Add</Button>} />
            )}
          </div>
          {steps.length > 0
            ? <Tree list={steps} listPath={['steps']} ctx={ctx} />
            : <p className="rounded-box border border-dashed border-line-2 px-4 py-8 text-center text-[13px] text-fg-3">No steps yet. Add one.</p>}
        </section>
        <div className="min-w-0 lg:sticky lg:top-4">
          {sel
            ? <Inspector key={keyOf(sel.path)} text={text} parsed={parsed} step={sel} problems={problemsIn(sel, problems)}
              readOnly={readOnly} pipelineId={pipelineId} onChange={onChange} onSelect={onSelect} onOpenYaml={onOpenYaml}
              onRemoved={() => {
                const list = listOf(sel.path);
                onSelect(sel.index > 0 ? [...list, sel.index - 1] : list.length > 1 ? list.slice(0, list[list.length - 2] === 'cases' ? -2 : -1) : null);
              }} />
            : <div className="rounded-card border border-dashed border-line-2 p-8 text-center text-[13px] text-fg-3">Add a step, and it opens here.</div>}
        </div>
      </div>
    </div>
  );
}

// ── The list ─────────────────────────────────────────────────────────────────

interface TreeCtx {
  sel?: StepView;
  problems: Problem[];
  readOnly: boolean;
  drag: { from: NodePath; type?: string } | null;
  drop: Drop | null;
  folded: Set<string>;
  onSelect: (p: NodePath) => void;
  onFold: (k: string) => void;
  onDragStart: (s: StepView) => void;
  onDragEnd: () => void;
  over: (e: DragEvent, d: Drop) => void;
  land: (e: DragEvent) => void;
  onMove: (s: StepView, d: -1 | 1, len: number) => void;
  onAddIn: (list: NodePath, step: Record<string, unknown>) => void;
}

function Tree({ list, listPath, ctx }: { list: StepView[]; listPath: NodePath; ctx: TreeCtx }) {
  return (
    <ol className="flex flex-col gap-2">
      {list.map((s) => {
        const k = keyOf(s.path);
        const open = !ctx.folded.has(k);
        const nested = s.substeps.length > 0 || s.type === 'switch';
        return (
          <li key={k}>
            <Row s={s} ctx={ctx} listPath={listPath} len={list.length} nested={nested} open={open} />
            {nested && open && (
              <div className="ml-[22px] mt-2 flex flex-col gap-2 border-l border-line-2 pl-3.5">
                {s.substeps.length > 0 && <>
                  <Tree list={s.substeps} listPath={[...s.path, 'steps']} ctx={ctx} />
                  <AddRow ctx={ctx} list={[...s.path, 'steps']} at={s.substeps.length} label={`Add a substep to ${s.name}`}
                    onAdd={() => ctx.onAddIn([...s.path, 'steps'], { name: 'Substep', run: 'echo "hello"' })} />
                </>}
                {s.type === 'switch' && <>
                  {(s.paths ?? []).map((p) => (
                    <div key={p.when} className="flex flex-col gap-2">
                      <PathLabel>When it is “{p.when}”</PathLabel>
                      {p.steps.length > 0 && <Tree list={p.steps} listPath={[...s.path, 'cases', p.when]} ctx={ctx} />}
                      <AddRow ctx={ctx} list={[...s.path, 'cases', p.when]} at={p.steps.length} label="Add a step to this path"
                        onAdd={() => ctx.onAddIn([...s.path, 'cases', p.when], { name: 'Step', run: 'echo "hello"' })} />
                    </div>
                  ))}
                  <PathLabel>Otherwise</PathLabel>
                  {Array.isArray(s.otherwise) ? <>
                    <Tree list={s.otherwise} listPath={[...s.path, 'otherwise']} ctx={ctx} />
                    <AddRow ctx={ctx} list={[...s.path, 'otherwise']} at={s.otherwise.length} label="Add a step to otherwise"
                      onAdd={() => ctx.onAddIn([...s.path, 'otherwise'], { name: 'Step', run: 'echo "hello"' })} />
                  </> : (
                    <div className="flex items-center gap-2 rounded-box border border-line bg-surface-2/50 px-3 py-2 text-[13px] text-fg-2">
                      {s.otherwise === 'continue' ? <>Go on to the next step</> : <><CircleX className="size-4 text-fg-3" />Stop the run</>}
                    </div>
                  )}
                </>}
              </div>
            )}
          </li>
        );
      })}
    </ol>
  );
}

function PathLabel({ children }: { children: ReactNode }) {
  return <div className="flex items-center gap-1.5 pt-1 font-mono text-[10.5px] uppercase tracking-[0.08em] text-run"><Split className="size-3" />{children}</div>;
}

function AddRow({ ctx, list, at, label, onAdd }: { ctx: TreeCtx; list: NodePath; at: number; label: string; onAdd: () => void }) {
  if (ctx.readOnly) return null;
  const here = ctx.drop && keyOf(ctx.drop.list) === keyOf(list) && ctx.drop.at === at;
  return (
    <button type="button" onClick={onAdd}
      onDragOver={(e) => ctx.over(e, { list, at })} onDrop={ctx.land}
      className={cx('flex items-center gap-2 rounded-box border border-dashed px-3 py-2 text-left text-[12.5px] transition-colors',
        here ? 'border-primary bg-primary-soft/40 text-fg' : 'border-line-2 text-fg-3 hover:border-line-3 hover:text-fg')}>
      <Plus className="size-3.5 shrink-0" /><span className="min-w-0 truncate">{here ? 'Put it here' : label}</span>
    </button>
  );
}

/** What a row says under its name: the description when it has one, else what the kind does. */
function subLine(s: StepView): ReactNode {
  if (s.description) return s.description;
  switch (s.type) {
    case 'approval': return 'Someone who may approve says yes';
    case 'confirm': return <>Type <span className="font-mono">{s.phrase || 'the pipeline’s name'}</span></>;
    case 'choice': return (s.options ?? []).map((o) => o.label).join(' · ') || 'No options yet';
    case 'mfa': return 'Authenticator code';
    case 'passkey': return 'Touch ID, Face ID or a security key';
    case 'switch': {
      const n = s.paths?.length ?? 0;
      const m = ANSWER.exec(s.value ?? '');
      return `${m ? `On the answer to ${m[1]}` : s.value ? `On ${s.value}` : 'Decides on nothing yet'} · ${n} path${n === 1 ? '' : 's'}`;
    }
    case 'action': return s.auto ? 'An action the run does by itself when it gets here' : 'An action: a button on the run';
    default: return s.children > 0 ? `${s.children} substep${s.children === 1 ? '' : 's'}` : null;
  }
}

function Row({ s, ctx, listPath, len, nested, open }: { s: StepView; ctx: TreeCtx; listPath: NodePath; len: number; nested: boolean; open: boolean }) {
  const ps = problemsIn(s, ctx.problems);
  // A parent's lines hold its children's: count only problems not inside one of them.
  const own = ps.filter((p) => ![...s.substeps, ...(s.paths ?? []).flatMap((x) => x.steps), ...(Array.isArray(s.otherwise) ? s.otherwise : [])].some((c) => problemsIn(c, [p]).length));
  const errs = own.filter((p) => p.severity !== 'warning').length;
  const on = ctx.sel && keyOf(ctx.sel.path) === keyOf(s.path);
  // The line goes above the row it lands before; after the last row, below it.
  const inList = !!ctx.drop && keyOf(ctx.drop.list) === keyOf(listPath);
  const before = inList && ctx.drop!.at === s.index;
  const after = inList && ctx.drop!.at === s.index + 1 && s.index === len - 1;
  const k = kindOf(s.type);
  const gate = k.tone === 'warn' || k.tone === 'key';
  const sub = subLine(s);
  return (
    <div className={cx('relative', ctx.drag && keyOf(ctx.drag.from) === keyOf(s.path) && 'opacity-50')}
      onDragOver={(e) => {
        const r = e.currentTarget.getBoundingClientRect();
        ctx.over(e, { list: listPath, at: e.clientY < r.top + r.height / 2 ? s.index : s.index + 1 });
      }}
      onDrop={ctx.land}>
      {(before || after) && <span aria-hidden className={cx('absolute inset-x-1 h-0.5 rounded-full bg-primary', before ? '-top-1.5' : '-bottom-1.5')} />}
      <div role="button" tabIndex={0} aria-pressed={on}
        draggable={!ctx.readOnly}
        onDragStart={(e) => { e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', s.label); ctx.onDragStart(s); }}
        onDragEnd={ctx.onDragEnd}
        onClick={() => ctx.onSelect(s.path)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); ctx.onSelect(s.path); }
          if (!ctx.readOnly && e.altKey && (e.key === 'ArrowUp' || e.key === 'ArrowDown')) { e.preventDefault(); ctx.onMove(s, e.key === 'ArrowUp' ? -1 : 1, len); }
        }}
        className={cx(
          'group/row flex min-h-[50px] cursor-pointer items-center gap-2.5 rounded-box border px-2.5 py-2 outline-none transition-colors focus-visible:ring-2 focus-visible:ring-primary/50',
          on ? 'border-primary-line bg-[color-mix(in_srgb,var(--primary)_6%,var(--surface))] shadow-[inset_3px_0_0_var(--primary)]' : 'border-line bg-surface hover:border-line-2',
          errs > 0 && !on && 'border-fail-line',
        )}>
        {!ctx.readOnly && <GripVertical className="size-4 shrink-0 cursor-grab text-fg-3/50 group-hover/row:text-fg-3" aria-hidden />}
        <span className="w-9 shrink-0 font-mono text-[12px] text-fg-3">{s.label}</span>
        <KindIcon kind={k} size={28} />
        <span className="min-w-0 flex-1">
          <span className={cx('block truncate text-[13.5px] font-semibold', gate && 'text-fg')}>{s.name}</span>
          {sub && <span className="block truncate text-[12.5px] text-fg-3">{sub}</span>}
        </span>
        {errs > 0 && <span className="shrink-0 rounded-[4px] border border-fail-line bg-fail-soft px-1.5 font-mono text-[11px] text-fail">{errs}</span>}
        {errs === 0 && own.length > 0 && <TriangleAlert className="size-3.5 shrink-0 text-warn" aria-label={`${own.length} unused field${own.length === 1 ? '' : 's'}`} />}
        {s.continueOnError && <span className="shrink-0 text-[11px] text-fg-3 max-sm:hidden">carries on</span>}
        {nested && (
          <button type="button" aria-label={open ? 'Fold' : 'Unfold'} aria-expanded={open}
            onClick={(e) => { e.stopPropagation(); ctx.onFold(keyOf(s.path)); }}
            className="grid size-6 shrink-0 place-items-center rounded-[5px] text-fg-3 hover:bg-surface-3 hover:text-fg">
            <ChevronDown className={cx('size-4 transition-transform', !open && '-rotate-90')} />
          </button>
        )}
      </div>
    </div>
  );
}

// ── The selected step ────────────────────────────────────────────────────────

function Label({ children, extra }: { children: ReactNode; extra?: ReactNode }) {
  return (
    <div className="mb-1.5 flex items-baseline justify-between gap-3">
      <span className="text-[13px] font-medium text-fg-2">{children}</span>
      {extra && <span className="text-[12px] text-fg-3">{extra}</span>}
    </div>
  );
}

function Note({ children, tone = 'neutral' }: { children: ReactNode; tone?: 'neutral' | 'warn' }) {
  return <p className={cx('rounded-box border px-3.5 py-3 text-[13px] leading-relaxed text-fg-2', tone === 'warn' ? 'border-warn-line bg-warn-soft/40' : 'border-line bg-surface-2/50')}>{children}</p>;
}

interface InspectorProps {
  text: string; parsed: Parsed; step: StepView; problems: Problem[]; readOnly: boolean; pipelineId: string;
  onChange: (n: string | null) => void; onSelect: (p: NodePath) => void; onOpenYaml: (line: number | null) => void; onRemoved: () => void;
}

function Inspector({ text, parsed, step: s, problems, readOnly, pipelineId, onChange, onSelect, onOpenYaml, onRemoved }: InspectorProps) {
  const set = (k: string, v: unknown) => onChange(setField(text, s.path, k, v));
  const k = kindOf(s.type);
  const total = parsed.steps.length;
  const where = s.depth === 0 ? `step ${s.label} of ${total}` : `substep ${s.label}`;
  const menu: MenuEntry[] = [
    { label: 'Show in YAML', icon: <FileCode2 />, onSelect: () => onOpenYaml(s.line) },
    ...(!readOnly ? [
      { label: 'Duplicate', icon: <Copy />, onSelect: () => { onChange(duplicateStepAt(text, s.path)); onSelect([...listOf(s.path), s.index + 1]); } },
      { separator: true } as const,
      { label: 'Delete', icon: <Trash2 />, danger: true, onSelect: () => { onChange(removeStepAt(text, s.path)); onRemoved(); } },
    ] : []),
  ];
  return (
    <section aria-label={`${s.name}: its settings`} className="flex flex-col gap-4 rounded-card border border-line bg-surface p-4 shadow-e1">
      <header className="flex items-start gap-3">
        <KindIcon kind={k} size={38} />
        <div className="min-w-0 flex-1">
          <h2 className="truncate text-[17px] font-semibold leading-tight">{s.name}</h2>
          <p className="mt-0.5 text-[12.5px] text-fg-3">{k.label} · {where}</p>
        </div>
        <Menu title={s.name} items={menu} trigger={<IconButton label="More for this step"><MoreHorizontal className="size-4" /></IconButton>} />
      </header>

      {problems.map((p, i) => {
        const key = removable(p);
        return (
          <div key={i} className={cx('flex items-start gap-3 rounded-box border px-3.5 py-3 text-[13px]', p.severity === 'warning' ? 'border-warn-line bg-warn-soft' : 'border-fail-line bg-fail-soft')}>
            {p.severity === 'warning' ? <TriangleAlert className="mt-0.5 size-4 shrink-0 text-warn" /> : <CircleX className="mt-0.5 size-4 shrink-0 text-fail" />}
            <span className="min-w-0 flex-1 leading-relaxed">{p.message}</span>
            {key && !readOnly
              ? <Button size="sm" onClick={() => onChange(deletePath(text, p.path!))}>Remove {key}</Button>
              : <Button size="sm" variant="ghost" onClick={() => onOpenYaml(p.line)}>Show in YAML</Button>}
          </div>
        );
      })}

      <Field label="Name"><Input value={s.name === '(no name)' ? '' : s.name} disabled={readOnly} onChange={(e) => set('name', e.target.value)} /></Field>

      {s.type === 'approval' && <Note tone="warn">The run stops here until someone who may approve presses Approve, on the run or on their phone. A watch can be set to pass its approvals by itself (Auto deploy); the other gates never pass by themselves.</Note>}
      {s.type === 'confirm' && <ConfirmForm s={s} parsed={parsed} readOnly={readOnly} set={set} />}
      {s.type === 'choice' && <ChoiceForm s={s} parsed={parsed} readOnly={readOnly} set={set} />}
      {s.type === 'mfa' && <Note>The run waits for a code from the authenticator app of whoever answers, checked at that moment: not the app of the person who started it. Someone with no app yet adds one in Account › Sign-in.</Note>}
      {s.type === 'passkey' && <Note>The run waits for the passkey of whoever answers: Touch ID, Face ID, Windows Hello or a security key. In the desktop app on a Mac, Touch ID.</Note>}
      {s.type === 'switch' && <SwitchForm text={text} s={s} parsed={parsed} readOnly={readOnly} set={set} onChange={onChange} onSelect={onSelect} />}
      {s.type === 'action' && (
        <>
          <div className="flex items-center gap-3 rounded-box border border-line bg-surface-2/50 px-3.5 py-3 text-[13px] text-fg-2">
            <span className="min-w-0 flex-1">A button on the run, on its own tile. What it does ({s.actions ?? 0} thing{s.actions === 1 ? '' : 's'}, in order) is edited in YAML.</span>
            <Button size="sm" onClick={() => onOpenYaml(s.line)}>Open in YAML</Button>
          </div>
          {/* auto: true (2.4.5, f206): CI starts CD with nobody pressing anything. */}
          <Switch checked={!!s.auto} disabled={readOnly} onChange={(on) => set('auto', on || undefined)}
            label="Runs by itself"
            description="When the run gets here, it does what it says, as a step: its outcomes go in the log, and a failure stops the run unless it may fail. The button stays, to do it again." />
        </>
      )}
      {!TOP_ONLY.has(s.type ?? '') && <StepFields text={text} s={s} readOnly={readOnly} pipelineId={pipelineId} set={set} onChange={onChange} onSelect={onSelect} />}

      <div>
        <Label extra="optional · shown under its name">Description</Label>
        <Input value={s.description ?? ''} disabled={readOnly} placeholder="What this step does, in a sentence" onChange={(e) => set('description', e.target.value)} />
      </div>
    </section>
  );
}

function ConfirmForm({ s, parsed, readOnly, set }: { s: StepView; parsed: Parsed; readOnly: boolean; set: (k: string, v: unknown) => void }) {
  return <>
    <Field label="Phrase to type" hint="Left empty, the pipeline’s name. Capitals and spaces at the ends do not count.">
      <Input mono value={s.phrase ?? ''} disabled={readOnly} placeholder={parsed.settings.appName} onChange={(e) => set('phrase', e.target.value)} />
    </Field>
    <Note tone="warn">The run stops here until someone who may run it types the phrase on the run. Never an API token, an agent or the assistant.</Note>
  </>;
}

function ChoiceForm({ s, parsed, readOnly, set }: { s: StepView; parsed: Parsed; readOnly: boolean; set: (k: string, v: unknown) => void }) {
  const opts = s.options ?? [];
  const write = (next: { label: string; stop: boolean }[]) => set('options', next.map((o) => (o.stop ? { label: o.label, stop: true } : o.label)));
  const id = choiceId(s);
  const used = parsed.steps.some((x) => x.type === 'switch' && ANSWER.exec(x.value ?? '')?.[1] === id);
  return <>
    <Field label="Question"><Input value={s.question ?? ''} disabled={readOnly} placeholder={s.name} onChange={(e) => set('question', e.target.value)} /></Field>
    <div>
      <Label extra="one button each, in this order">Options</Label>
      <div className="overflow-hidden rounded-box border border-line">
        {opts.map((o, i) => (
          <div key={i} className="flex items-center gap-2.5 border-b border-line px-3 py-1.5 last:border-b-0">
            <input value={o.label} disabled={readOnly} aria-label={`Option ${i + 1}`} spellCheck={false}
              onChange={(e) => write(opts.map((x, j) => (j === i ? { ...x, label: e.target.value } : x)))}
              className="h-8 min-w-0 flex-1 bg-transparent text-[13.5px] text-fg outline-none" />
            <Checkbox checked={o.stop} disabled={readOnly} label={<span className="text-[12.5px] text-fg-2">stops the run</span>}
              onChange={(c) => write(opts.map((x, j) => (j === i ? { ...x, stop: c } : x)))} />
            {!readOnly && <IconButton size="sm" label="Remove option" onClick={() => write(opts.filter((_, j) => j !== i))}><X className="size-3.5" /></IconButton>}
          </div>
        ))}
        {!readOnly && (
          <button type="button" onClick={() => write([...opts, { label: `Option ${opts.length + 1}`, stop: false }])}
            className={cx('flex w-full items-center gap-2 px-3 py-2.5 text-[12.5px] text-fg-3 hover:bg-surface-2 hover:text-fg', opts.length > 0 && 'border-t border-line')}>
            <Plus className="size-3.5" />Add an option
          </button>
        )}
      </div>
    </div>
    <Field label="Answer id" hint={<>Steps after it read the answer as <code className="font-mono">{`\${{ steps.${id || 'id'}.answer }}`}</code>, and as <code className="font-mono">EZP_ANSWER_{(id || 'id').toUpperCase().replace(/[^A-Z0-9]+/g, '_')}</code>{used ? '. A switch decides on it.' : '.'}</>}>
      <Input mono value={s.id ?? ''} disabled={readOnly} placeholder={choiceId({ name: s.name })} onChange={(e) => set('id', e.target.value)} />
    </Field>
  </>;
}

function SwitchForm({ text, s, parsed, readOnly, set, onChange, onSelect }: {
  text: string; s: StepView; parsed: Parsed; readOnly: boolean; set: (k: string, v: unknown) => void; onChange: (n: string | null) => void; onSelect: (p: NodePath) => void;
}) {
  const at = s.path[1] as number;
  const choices = parsed.steps.slice(0, at).filter((x) => x.type === 'choice');
  const m = ANSWER.exec(s.value ?? '');
  const on = m ? choices.find((c) => choiceId(c) === m[1]) : undefined;
  const [custom, setCustom] = useState(!on);
  const options = (on?.options ?? []).filter((o) => !o.stop).map((o) => o.label);
  const missing = options.filter((o) => !(s.paths ?? []).some((p) => sameText(p.when) === sameText(o)));
  const other = Array.isArray(s.otherwise) ? 'steps' : s.otherwise ?? 'stop';
  const next = parsed.steps[at + 1];
  return <>
    <div>
      <Label>Decides on</Label>
      <Select value={custom ? '' : on ? choiceId(on) : ''} disabled={readOnly}
        onChange={(e) => { const id = e.target.value; if (!id) { setCustom(true); return; } setCustom(false); set('value', `\${{ steps.${id}.answer }}`); }}>
        {choices.map((c) => <option key={choiceId(c)} value={choiceId(c)}>The answer to {c.name} (step {c.label})</option>)}
        <option value="">A variable…</option>
      </Select>
      {custom && <Input mono className="mt-2" value={s.value ?? ''} disabled={readOnly} placeholder="${{ TARGET }}" onChange={(e) => set('value', e.target.value)} />}
      <p className="mt-1.5 text-[12px] text-fg-3">{choices.length ? 'Or a variable, such as ${{ TARGET }}, set anywhere above this step.' : 'A variable, such as ${{ TARGET }}. Add a Choice above it to decide on someone’s answer.'}</p>
    </div>
    <div>
      <div className="mb-2 font-mono text-[10.5px] uppercase tracking-[0.1em] text-fg-3">Paths</div>
      <div className="flex flex-col gap-2.5">
        {(s.paths ?? []).map((p) => (
          <PathCard key={p.when} when={p.when} steps={p.steps} readOnly={readOnly} unknown={!!on && !options.some((o) => sameText(o) === sameText(p.when))}
            onRename={(to) => onChange(renamePath(text, s.path, p.when, to))}
            onRemove={() => onChange(removePath(text, s.path, p.when))}
            onAdd={() => { onChange(insertStep(text, [...s.path, 'cases', p.when], { name: 'Step', run: 'echo "hello"' })); onSelect([...s.path, 'cases', p.when, p.steps.length]); }}
            onSelect={onSelect} />
        ))}
        <div className="rounded-box border border-line bg-surface-2/50 p-3">
          <div className="flex items-center gap-3">
            <span className="text-[13px] font-medium text-fg-2">Otherwise</span>
            <span className="flex-1" />
            <Select className="w-[230px]" value={other} disabled={readOnly} onChange={(e) => onChange(setOtherwise(text, s.path, e.target.value as 'stop' | 'continue' | 'steps'))}>
              <option value="stop">Stop the run</option>
              <option value="continue">{next ? `Go on to step ${next.label}` : 'Go on'}</option>
              <option value="steps">Run steps of its own</option>
            </Select>
          </div>
          {Array.isArray(s.otherwise) && <StepList steps={s.otherwise} onSelect={onSelect} />}
          {!Array.isArray(s.otherwise) && <p className="mt-1.5 text-[12px] text-fg-3">When the value matches no path.</p>}
        </div>
      </div>
      {!readOnly && (
        <div className="mt-2.5 flex flex-wrap gap-2">
          {missing.map((o) => (
            <Button key={o} size="sm" icon={<Plus className="size-3.5" />} onClick={() => onChange(addPath(text, s.path, o, [{ name: o, run: `echo "${o.replace(/"/g, '')}"` }]))}>A path for “{o}”</Button>
          ))}
          {!missing.length && <Button size="sm" icon={<Plus className="size-3.5" />} onClick={() => {
            let n = 'value', i = 2; while ((s.paths ?? []).some((p) => p.when === n)) n = `value ${i++}`;
            onChange(addPath(text, s.path, n, [{ name: 'Step', run: 'echo "hello"' }]));
          }}>Add a path</Button>}
        </div>
      )}
    </div>
    <p className="text-[12px] leading-relaxed text-fg-3">
      {on ? 'The answers come from the choice’s options, so a path names one of them. ' : ''}On a run, the block shows every path and greys the ones not taken. A path’s steps can have substeps; gates and actions stay at the top.
    </p>
  </>;
}

function PathCard({ when, steps, readOnly, unknown, onRename, onRemove, onAdd, onSelect }: {
  when: string; steps: StepView[]; readOnly: boolean; unknown: boolean;
  onRename: (to: string) => void; onRemove: () => void; onAdd: () => void; onSelect: (p: NodePath) => void;
}) {
  // Keyed by its value: a rename makes a new card, so this starts again from it.
  const [name, setName] = useState(when);
  const done = () => { const t = name.trim(); if (t && t !== when) onRename(t); else setName(when); };
  return (
    <div className={cx('rounded-box border bg-surface-2/50 p-3', unknown ? 'border-warn-line' : 'border-line')}>
      <div className="flex items-center gap-2.5">
        <span className="shrink-0 text-[13px] text-fg-2">When it is</span>
        <input value={name} disabled={readOnly} aria-label="When it is" spellCheck={false}
          onChange={(e) => setName(e.target.value)} onBlur={done} onKeyDown={(e) => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur(); }}
          className="h-7 min-w-0 flex-1 rounded-[6px] border border-line-2 bg-bg-2 px-2 font-mono text-[12.5px] text-fg outline-none focus:border-primary" />
        <span className="shrink-0 text-[12px] text-fg-3">{steps.length} step{steps.length === 1 ? '' : 's'}</span>
        {!readOnly && <IconButton size="sm" label={`Remove the path ${when}`} onClick={onRemove}><Trash2 className="size-3.5" /></IconButton>}
      </div>
      {unknown && <p className="mt-1.5 text-[12px] text-warn">No option of the choice is “{when}”, so this path never runs.</p>}
      <StepList steps={steps} onSelect={onSelect} />
      {!readOnly && <button type="button" onClick={onAdd} className="mt-1.5 flex items-center gap-2 px-1 py-1 text-[12.5px] text-fg-3 hover:text-fg"><Plus className="size-3.5" />Add a step to this path</button>}
    </div>
  );
}

function StepList({ steps, onSelect }: { steps: StepView[]; onSelect: (p: NodePath) => void }) {
  if (!steps.length) return null;
  return (
    <ul className="mt-2 flex flex-col gap-1">
      {steps.map((x) => (
        <li key={keyOf(x.path)}>
          <button type="button" onClick={() => onSelect(x.path)} className="flex w-full items-center gap-2 rounded-[6px] bg-surface px-2.5 py-1.5 text-left text-[13px] hover:bg-surface-3">
            <KindIcon type={x.type} size={20} />
            <span className="min-w-0 flex-1 truncate">{x.name}</span>
            {x.children > 0 && <span className="shrink-0 text-[11.5px] text-fg-3">{x.children} substeps</span>}
          </button>
        </li>
      ))}
    </ul>
  );
}

/** A step that runs something: its command (or its substeps), folder, shell, what a failure does, its variables. */
function StepFields({ text, s, readOnly, pipelineId, set, onChange, onSelect }: {
  text: string; s: StepView; readOnly: boolean; pipelineId: string; set: (k: string, v: unknown) => void; onChange: (n: string | null) => void; onSelect: (p: NodePath) => void;
}) {
  const cmd = useRef<HTMLTextAreaElement>(null);
  const [picking, setPicking] = useState(false);
  const shells = s.shell && !SHELLS.includes(s.shell) ? [...SHELLS, s.shell] : SHELLS;
  return <>
    {s.children > 0 ? (
      <div>
        <Label extra="in order; they share its folder, shell and variables unless they set their own">Substeps</Label>
        <div className="rounded-box border border-line bg-surface-2/50 p-2">
          <StepList steps={s.substeps} onSelect={onSelect} />
          {!readOnly && <button type="button" onClick={() => { onChange(addSubstep(text, s.path, { name: 'Substep', run: 'echo "hello"' })); onSelect([...s.path, 'steps', s.children]); }}
            className="mt-1.5 flex items-center gap-2 px-1 py-1 text-[12.5px] text-fg-3 hover:text-fg"><Plus className="size-3.5" />Add a substep</button>}
        </div>
      </div>
    ) : (
      <div className="relative">
        <Label extra={<>runs in the shell below{!readOnly && <> · <button type="button" className="text-primary-hi hover:underline" onClick={() => setPicking(true)}>Insert variable</button></>}</>}>Command</Label>
        <CodeArea ref={cmd} value={s.run ?? ''} readOnly={readOnly} onChange={(v) => set('run', v)} />
        {picking && (
          <VariablePicker pipelineId={pipelineId} className="absolute right-0 top-7"
            onClose={() => setPicking(false)}
            onPick={(k) => { setPicking(false); if (cmd.current) typeInto(cmd.current, `\${${k}}`); }} />
        )}
        {!readOnly && <button type="button" className="mt-1.5 text-[12px] text-fg-3 hover:text-fg" onClick={() => { onChange(addSubstep(text, s.path, { name: 'Substep', run: 'echo "hello"' })); onSelect([...s.path, 'steps', 1]); }}>
          Split it into substeps
        </button>}
      </div>
    )}
    <div className="grid gap-4 sm:grid-cols-2">
      <div>
        <Label extra="inside the run’s workspace">Working folder</Label>
        <Input mono leading={<Folder />} value={s.cwd ?? ''} placeholder="the workspace itself" disabled={readOnly} onChange={(e) => set('cwd', e.target.value)} />
      </div>
      <div>
        <Label>Shell</Label>
        <Select className="font-mono" value={s.shell ?? ''} disabled={readOnly} onChange={(e) => set('shell', e.target.value)}>
          <option value="">{s.depth > 0 ? 'its step’s' : 'the server’s default'}</option>
          {shells.map((x) => <option key={x} value={x}>{x}</option>)}
        </Select>
      </div>
    </div>
    <div>
      <Label>If it fails</Label>
      <Segmented label="If it fails" value={s.continueOnError ? 'carry' : 'stop'} onChange={(v) => !readOnly && set('continueOnError', v === 'carry')}
        items={[{ id: 'stop', label: 'Stop the run' }, { id: 'carry', label: 'Carry on to the next step' }]} />
    </div>
    <StepEnv env={s.env} readOnly={readOnly} onChange={(m) => set('env', m)} />
  </>;
}

/** A step's own variables: key = value rows, written as its `env:` map. */
function StepEnv({ env, readOnly, onChange }: { env: [string, string][]; readOnly: boolean; onChange: (m: Record<string, string>) => void }) {
  // Rows being typed (a key not valid yet is kept here, not in the file).
  const [rows, setRows] = useState<[string, string][]>(env);
  const sig = JSON.stringify(env);
  // The file changed under it (the YAML view, Undo): start from the file again, unless it says what the rows say.
  const [seen, setSeen] = useState(sig);
  if (seen !== sig) {
    setSeen(sig);
    if (JSON.stringify(rows.filter(([k]) => KEY_OK.test(k))) !== sig) setRows(JSON.parse(sig));
  }
  const write = (next: [string, string][]) => {
    setRows(next);
    onChange(Object.fromEntries(next.filter(([k]) => KEY_OK.test(k))));
  };
  return (
    <div>
      <Label extra="wins over the pipeline’s, the group’s and app-wide">Environment for this step</Label>
      <div className="overflow-hidden rounded-box border border-line">
        {rows.map(([k, v], i) => (
          <div key={i} className="grid grid-cols-[minmax(0,2fr)_16px_minmax(0,3fr)_32px] items-center gap-2 border-b border-line px-3 py-1.5 last:border-b-0">
            <input value={k} disabled={readOnly} placeholder="NAME" aria-label="Variable name" spellCheck={false}
              onChange={(e) => write(rows.map((r, j) => (j === i ? [e.target.value.toUpperCase().replace(/[^A-Z0-9_]/g, '_'), r[1]] : r)))}
              className={cx('h-8 min-w-0 bg-transparent font-mono text-[12.5px] outline-none', k && !KEY_OK.test(k) ? 'text-fail' : 'text-primary-hi')} />
            <span className="text-center font-mono text-fg-3">=</span>
            <input value={v} disabled={readOnly} placeholder="value" aria-label={`${k || 'Variable'} value`} spellCheck={false}
              onChange={(e) => write(rows.map((r, j) => (j === i ? [r[0], e.target.value] : r)))}
              className="h-8 min-w-0 bg-transparent font-mono text-[12.5px] text-fg outline-none" />
            {!readOnly && <IconButton size="sm" label="Remove variable" onClick={() => write(rows.filter((_, j) => j !== i))}><X className="size-3.5" /></IconButton>}
          </div>
        ))}
        {!readOnly && (
          <button type="button" onClick={() => setRows([...rows, ['', '']])}
            className={cx('flex w-full items-center gap-2 px-3 py-2.5 text-[12.5px] text-fg-3 hover:bg-surface-2 hover:text-fg', rows.length > 0 && 'border-t border-line')}>
            <Plus className="size-3.5" />Add a variable
          </button>
        )}
        {readOnly && rows.length === 0 && <p className="px-3 py-2.5 text-[12.5px] text-fg-3">None</p>}
      </div>
      <p className="mt-1.5 text-[12px] text-fg-3">For a variable more than one step uses, or a secret, use the Environment tab: it can be described there, and kept hidden.</p>
    </div>
  );
}

/** A small code box with line numbers, for a step's command. */
function CodeArea({ value, onChange, readOnly, ref }: { value: string; onChange: (v: string) => void; readOnly: boolean; ref?: Ref<HTMLTextAreaElement> }) {
  const n = Math.max(3, value.split('\n').length + (value.endsWith('\n') ? 0 : 1));
  return (
    <div className="flex overflow-hidden rounded-box border border-line-2 bg-log-bg font-mono text-[13px] leading-5 focus-within:border-primary-line focus-within:shadow-[0_0_0_3px_var(--primary-soft)]">
      <div aria-hidden className="select-none py-2.5 pl-3 pr-2.5 text-right text-fg-3/70">
        {Array.from({ length: n }, (_, i) => <div key={i}>{i + 1}</div>)}
      </div>
      <textarea ref={ref} value={value} readOnly={readOnly} spellCheck={false} wrap="off" rows={n} aria-label="Command"
        onChange={(e) => onChange(e.target.value)}
        onKeyDown={(e) => { if (e.key === 'Tab' && !e.shiftKey) { e.preventDefault(); typeInto(e.currentTarget, '  '); } }}
        className="min-w-0 flex-1 resize-none overflow-x-auto whitespace-pre bg-transparent py-2.5 pr-3 text-log-fg outline-none" />
    </div>
  );
}
