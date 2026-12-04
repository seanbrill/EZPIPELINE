/**
 * The Visual view of the Steps editor (design R5b, f161).
 *
 * Left: the pipeline's settings, then its steps as cards, dragged to reorder
 * (or Alt+↑/↓ on a focused card). Right: the selected step as a form: name,
 * command, folder, shell, what happens if it fails, its own variables and a
 * description. Every change is written into the YAML as it is made, so the
 * other view and Save always see one file. A problem in the step is shown at
 * the top of its form with the fix when there is one.
 */
import { useEffect, useRef, useState } from 'react';
import type { ReactNode, Ref } from 'react';
import { ChevronRight, CircleX, Copy, Folder, GripVertical, Layers, Plus, Settings2, ShieldCheck, Trash2, TriangleAlert, X, Zap } from 'lucide-react';
import { Button, IconButton } from '../../ui/Button';
import { Field, Input, Select } from '../../ui/Field';
import { Segmented } from '../../ui/Tabs';
import { Switch } from '../../ui/Toggle';
import { cx } from '../../ui/cx';
import type { Parsed, Problem, StepView } from './model';
import { deletePath, duplicateStep, moveStep, problemsIn, removable, removeStep, setRootField, setStepField } from './model';
import { VariablePicker } from './VariablePicker';
import { typeInto } from './YamlPane';
import { useLive } from '../../../contexts/LiveContext';
import { EnvSelect } from '../EnvSelect';

export type Selection = number | 'settings';

const SHELLS = ['/bin/bash', '/bin/sh', '/bin/zsh', 'pwsh'];
const KEY_OK = /^[A-Za-z_][A-Za-z0-9_]*$/;
const firstLine = (s?: string) => (s ?? '').split('\n').find((l) => l.trim()) ?? '';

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

export function VisualPane({ text, parsed, problems, readOnly, pipelineId, selected, onSelect, onChange, onOpenYaml }: Props) {
  const [drag, setDrag] = useState<{ from: number; over: number } | null>(null);
  const listRef = useRef<HTMLOListElement>(null);

  if (!parsed.ok) {
    return (
      <div className="grid flex-1 place-items-center p-10 text-center">
        <div className="max-w-[420px]">
          <CircleX className="mx-auto mb-3 size-6 text-fail" />
          <p className="text-[14px] font-medium">The file does not read as YAML right now</p>
          <p className="mt-1 text-[13px] text-fg-3">The steps show again once it does. The problem is marked on its line in the YAML view.</p>
          <Button className="mt-4" onClick={() => onOpenYaml(problems[0]?.line ?? null)}>Open the YAML</Button>
        </div>
      </div>
    );
  }

  const { steps, settings } = parsed;
  const move = (from: number, to: number) => {
    onChange(moveStep(text, from, to));
    if (selected === from) onSelect(to);
  };

  return (
    <div className="grid min-h-0 flex-1 md:grid-cols-[minmax(300px,400px)_minmax(0,1fr)]">
      {/* The list */}
      <div className="min-h-0 overflow-y-auto border-line bg-bg-2/30 p-3 md:border-r">
        <button type="button" onClick={() => onSelect('settings')}
          className={cx('flex w-full items-center gap-3 rounded-box border px-3.5 py-3 text-left transition-colors', selected === 'settings' ? 'border-primary-line bg-primary-soft/40' : 'border-line bg-surface hover:border-line-2')}>
          <Settings2 className="size-4 shrink-0 text-fg-2" />
          <span className="min-w-0 flex-1">
            <span className="block text-[13.5px] font-semibold">Pipeline settings</span>
            <span className="block truncate text-[12.5px] text-fg-3">
              {[settings.environment || 'no environment', settings.version && `v${settings.version}`, settings.requireConfirmation && 'asks before running'].filter(Boolean).join(' · ')}
            </span>
          </span>
          <ChevronRight className="size-4 shrink-0 text-fg-3" />
        </button>

        <div className="mb-2 mt-4 flex items-baseline justify-between px-1">
          <span className="font-mono text-[10.5px] uppercase tracking-[0.1em] text-fg-3">Steps</span>
          {!readOnly && steps.length > 1 && <span className="text-[11.5px] text-fg-3">drag to reorder</span>}
        </div>
        <ol ref={listRef} className="flex flex-col gap-2">
          {steps.map((s) => {
            const ps = problemsIn(s, problems);
            const errs = ps.filter((p) => p.severity !== 'warning').length;
            const gate = s.type === 'approval';
            const on = selected === s.index;
            const over = drag && drag.over === s.index && drag.from !== s.index;
            return (
              <li key={s.index}
                draggable={!readOnly}
                onDragStart={(e) => { e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', String(s.index)); setDrag({ from: s.index, over: s.index }); }}
                onDragOver={(e) => { if (!drag) return; e.preventDefault(); if (drag.over !== s.index) setDrag({ ...drag, over: s.index }); }}
                onDrop={(e) => { e.preventDefault(); if (drag) move(drag.from, s.index); setDrag(null); }}
                onDragEnd={() => setDrag(null)}
                className={cx('relative', drag?.from === s.index && 'opacity-50')}>
                {over && <span aria-hidden className={cx('absolute inset-x-1 h-0.5 rounded-full bg-primary', drag!.from > s.index ? '-top-1.5' : '-bottom-1.5')} />}
                <div role="button" tabIndex={0} aria-pressed={on}
                  onClick={() => onSelect(s.index)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onSelect(s.index); }
                    if (!readOnly && e.altKey && (e.key === 'ArrowUp' || e.key === 'ArrowDown')) {
                      e.preventDefault();
                      const to = s.index + (e.key === 'ArrowUp' ? -1 : 1);
                      if (to >= 0 && to < steps.length) {
                        move(s.index, to);
                        requestAnimationFrame(() => (listRef.current?.children[to]?.querySelector('[role=button]') as HTMLElement | null)?.focus());
                      }
                    }
                  }}
                  className={cx(
                    'group/card flex cursor-pointer gap-2.5 rounded-box border px-3 py-2.5 outline-none transition-colors focus-visible:ring-2 focus-visible:ring-primary/50',
                    gate ? 'border-warn-line bg-warn-soft/50' : 'bg-surface',
                    on ? (gate ? 'shadow-[inset_3px_0_0_var(--warn)]' : 'border-primary-line shadow-[inset_3px_0_0_var(--primary)]') : !gate && 'border-line hover:border-line-2',
                    errs > 0 && !on && 'border-fail-line',
                  )}>
                  {!readOnly && <GripVertical className="mt-0.5 size-4 shrink-0 cursor-grab text-fg-3/60 group-hover/card:text-fg-3" aria-hidden />}
                  {gate
                    ? <ShieldCheck className="mt-0.5 size-4 shrink-0 text-warn" />
                    : <span className={cx('mt-px grid h-5 min-w-5 shrink-0 place-items-center rounded-[5px] font-mono text-[11px]', on ? 'bg-primary text-primary-ink' : 'bg-surface-3 text-fg-3')}>{s.index + 1}</span>}
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[13.5px] font-semibold">{s.name}</span>
                    {gate ? <span className="block text-[12.5px] text-fg-3">Waits for someone who may approve</span>
                      : s.type === 'action' ? <span className="flex items-center gap-1 text-[12.5px] text-fg-3"><Zap className="size-3" />An action, pressed on a finished run</span>
                        : s.children > 0 ? <span className="flex items-center gap-1 text-[12.5px] text-fg-3"><Layers className="size-3" />{s.children} substeps</span>
                          : <span className="block truncate font-mono text-[12px] text-fg-3">{firstLine(s.run) || 'no command yet'}</span>}
                    {(s.cwd || s.shell || errs > 0 || ps.length > 0 || s.continueOnError) && (
                      <span className="mt-1.5 flex flex-wrap gap-1">
                        {s.cwd && <Chip>{s.cwd}</Chip>}
                        {s.shell && <Chip>{s.shell.split('/').pop()}</Chip>}
                        {s.continueOnError && <Chip>carries on if it fails</Chip>}
                        {errs > 0 && <Chip tone="fail">{errs} problem{errs === 1 ? '' : 's'}</Chip>}
                        {errs === 0 && ps.length > 0 && <Chip tone="warn">{ps.length} unused field{ps.length === 1 ? '' : 's'}</Chip>}
                      </span>
                    )}
                  </span>
                </div>
              </li>
            );
          })}
        </ol>
        {steps.length === 0 && <p className="px-1 py-6 text-center text-[13px] text-fg-3">No steps yet. Add one above.</p>}
      </div>

      {/* The form */}
      <div className="min-h-0 overflow-y-auto px-6 py-5 max-md:border-t max-md:border-line">
        {selected === 'settings' || !steps[selected]
          ? <SettingsForm text={text} parsed={parsed} readOnly={readOnly} pipelineId={pipelineId} onChange={onChange} />
          : <StepForm key={selected} text={text} step={steps[selected]} total={steps.length} problems={problemsIn(steps[selected], problems)}
            readOnly={readOnly} pipelineId={pipelineId} onChange={onChange} onOpenYaml={onOpenYaml}
            onRemoved={() => onSelect(steps.length > 1 ? Math.max(0, (selected as number) - 1) : 'settings')}
            onDuplicated={() => onSelect((selected as number) + 1)} />}
      </div>
    </div>
  );
}

function Chip({ children, tone }: { children: ReactNode; tone?: 'fail' | 'warn' }) {
  return (
    <span className={cx('inline-flex h-[18px] items-center rounded-[4px] border px-1.5 font-mono text-[11px]',
      tone === 'fail' ? 'border-fail-line bg-fail-soft text-fail' : tone === 'warn' ? 'border-warn-line bg-warn-soft text-warn' : 'border-line-2 bg-bg-2 text-fg-3')}>{children}</span>
  );
}

function Label({ children, extra }: { children: ReactNode; extra?: ReactNode }) {
  return (
    <div className="mb-1.5 flex items-baseline justify-between gap-3">
      <span className="text-[13px] font-medium text-fg-2">{children}</span>
      {extra && <span className="text-[12px] text-fg-3">{extra}</span>}
    </div>
  );
}

function SettingsForm({ text, parsed, readOnly, pipelineId, onChange }: { text: string; parsed: Parsed; readOnly: boolean; pipelineId: string; onChange: (n: string | null) => void }) {
  const s = parsed.settings;
  const { pipelines } = useLive();
  const group = pipelines.find((p) => p.id === pipelineId)?.group;
  const set = (k: string, v: string | boolean) => onChange(setRootField(text, k, v));
  return (
    <div className="flex max-w-[640px] flex-col gap-4">
      <header className="flex items-center gap-3">
        <span className="grid size-9 place-items-center rounded-box border border-line-2 bg-surface-2 text-fg-2"><Settings2 className="size-[18px]" /></span>
        <div>
          <h2 className="text-[17px] font-semibold">Pipeline settings</h2>
          <p className="text-[12.5px] text-fg-3">The lines above its steps</p>
        </div>
      </header>
      <Field label="Name"><Input value={s.appName} disabled={readOnly} onChange={(e) => set('appName', e.target.value)} /></Field>
      <Field label="Description" hint="Shown under its name on the Pipelines page">
        <Input value={s.description} disabled={readOnly} placeholder="What it does, in a sentence" onChange={(e) => set('description', e.target.value)} />
      </Field>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Environment" hint="Its groups' first, then everywhere's. Admin › Environments has the list.">
          <EnvSelect value={s.environment} group={group} disabled={readOnly} onChange={(v) => set('environment', v)} />
        </Field>
        <Field label="Version"><Input mono value={s.version} disabled={readOnly} placeholder="1.0.0" onChange={(e) => set('version', e.target.value)} /></Field>
      </div>
      <div className="rounded-box border border-line px-4 py-3">
        <Switch checked={s.requireConfirmation} disabled={readOnly} onChange={(c) => set('requireConfirmation', c)}
          label="Ask before running" description="Run asks “are you sure?” first. For a pipeline that changes production." />
      </div>
    </div>
  );
}

interface StepFormProps {
  text: string; step: StepView; total: number; problems: Problem[]; readOnly: boolean; pipelineId: string;
  onChange: (n: string | null) => void; onOpenYaml: (line: number | null) => void; onRemoved: () => void; onDuplicated: () => void;
}

function StepForm({ text, step: s, total, problems, readOnly, pipelineId, onChange, onOpenYaml, onRemoved, onDuplicated }: StepFormProps) {
  const set = (k: string, v: string | boolean | Record<string, string> | undefined) => onChange(setStepField(text, s.index, k, v));
  const cmd = useRef<HTMLTextAreaElement>(null);
  const [picking, setPicking] = useState(false);
  const gate = s.type === 'approval';
  const special = gate || s.type === 'action' || s.children > 0;
  const shells = s.shell && !SHELLS.includes(s.shell) ? [...SHELLS, s.shell] : SHELLS;

  return (
    <div className="flex max-w-[760px] flex-col gap-4">
      <header className="flex items-start gap-3">
        {gate
          ? <span className="grid size-9 shrink-0 place-items-center rounded-box border border-warn-line bg-warn-soft text-warn"><ShieldCheck className="size-[18px]" /></span>
          : <span className="grid size-9 shrink-0 place-items-center rounded-box bg-primary font-mono text-[14px] font-semibold text-primary-ink">{s.index + 1}</span>}
        <div className="min-w-0 flex-1">
          <h2 className="truncate text-[17px] font-semibold">{s.name}</h2>
          <p className="text-[12.5px] text-fg-3">{gate ? 'Approval gate · ' : ''}Step {s.index + 1} of {total}</p>
        </div>
        {!readOnly && <>
          <IconButton label="Duplicate step" onClick={() => { onChange(duplicateStep(text, s.index)); onDuplicated(); }}><Copy className="size-4" /></IconButton>
          <IconButton label="Delete step" className="text-fail hover:text-fail" onClick={() => { onChange(removeStep(text, s.index)); onRemoved(); }}><Trash2 className="size-4" /></IconButton>
        </>}
      </header>

      {problems.map((p, i) => {
        const k = removable(p);
        return (
          <div key={i} className={cx('flex items-start gap-3 rounded-box border px-3.5 py-3 text-[13px]', p.severity === 'warning' ? 'border-warn-line bg-warn-soft' : 'border-fail-line bg-fail-soft')}>
            {p.severity === 'warning' ? <TriangleAlert className="mt-0.5 size-4 shrink-0 text-warn" /> : <CircleX className="mt-0.5 size-4 shrink-0 text-fail" />}
            <span className="min-w-0 flex-1 leading-relaxed">{p.message}</span>
            {k && !readOnly
              ? <Button size="sm" onClick={() => onChange(deletePath(text, p.path!))}>Remove {k}</Button>
              : <Button size="sm" variant="ghost" onClick={() => onOpenYaml(p.line)}>Show in YAML</Button>}
          </div>
        );
      })}

      <Field label="Name"><Input value={s.name === '(no name)' ? '' : s.name} disabled={readOnly} onChange={(e) => set('name', e.target.value)} /></Field>

      {gate && (
        <p className="rounded-box border border-warn-line bg-warn-soft/50 px-3.5 py-3 text-[13px] leading-relaxed text-fg-2">
          The run stops here until someone who may approve presses Approve, on the run or in the notification. A watch can be set to pass its gates by itself (Auto deploy).
        </p>
      )}
      {(s.type === 'action' || s.children > 0) && (
        <div className="flex items-center gap-3 rounded-box border border-line bg-surface-2/50 px-3.5 py-3 text-[13px] text-fg-2">
          {s.type === 'action' ? <Zap className="size-4 shrink-0 text-fg-3" /> : <Layers className="size-4 shrink-0 text-fg-3" />}
          <span className="min-w-0 flex-1">{s.type === 'action' ? 'An action step is a chain someone presses on a finished run. Its chain is edited in YAML.' : `Its ${s.children} substeps are edited in YAML.`}</span>
          <Button size="sm" onClick={() => onOpenYaml(s.line)}>Open in YAML</Button>
        </div>
      )}

      {!special && <>
        <div className="relative">
          <Label extra={<>runs in the shell below{!readOnly && <> · <button type="button" className="text-primary-hi hover:underline" onClick={() => setPicking(true)}>Insert variable</button></>}</>}>Command</Label>
          <CodeArea ref={cmd} value={s.run ?? ''} readOnly={readOnly} onChange={(v) => set('run', v)} />
          {picking && (
            <VariablePicker pipelineId={pipelineId} className="absolute right-0 top-7"
              onClose={() => setPicking(false)}
              onPick={(k) => { setPicking(false); if (cmd.current) typeInto(cmd.current, `\${${k}}`); }} />
          )}
        </div>
        <div className="grid gap-4 sm:grid-cols-2">
          <div>
            <Label extra="inside the run’s workspace">Working folder</Label>
            <Input mono leading={<Folder />} value={s.cwd ?? ''} placeholder="the workspace itself" disabled={readOnly} onChange={(e) => set('cwd', e.target.value)} />
          </div>
          <div>
            <Label>Shell</Label>
            <Select className="font-mono" value={s.shell ?? ''} disabled={readOnly} onChange={(e) => set('shell', e.target.value)}>
              <option value="">the server’s default</option>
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
      </>}

      <div>
        <Label extra="optional · shown as the step’s hint on a run">Description</Label>
        <Input value={s.description ?? ''} disabled={readOnly} placeholder="What this step does, in a sentence" onChange={(e) => set('description', e.target.value)} />
      </div>
    </div>
  );
}

/** A step's own variables: key = value rows, written as its `env:` map. */
function StepEnv({ env, readOnly, onChange }: { env: [string, string][]; readOnly: boolean; onChange: (m: Record<string, string>) => void }) {
  // Rows being typed (a key not valid yet is kept here, not in the file).
  const [rows, setRows] = useState<[string, string][]>(env);
  const sig = JSON.stringify(env);
  useEffect(() => { setRows((r) => (JSON.stringify(r.filter(([k]) => KEY_OK.test(k))) === sig ? r : JSON.parse(sig))); }, [sig]);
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
