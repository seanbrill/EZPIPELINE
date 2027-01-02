/**
 * A switch on a run (2.2.0, f189 ④): one lane per path. The path taken runs and reports like
 * substeps; the others say not taken and grey out. Before the run reaches it, every lane is
 * just what it would run.
 */
import { CircleX, Split } from 'lucide-react';
import type { BuildHistoryEntry, RunStep, Substep } from '../../types/build';
import { formatDurationCompact } from '../../helpers/formatDuration';
import { Card } from '../ui/Feedback';
import { cx } from '../ui/cx';
import { StepIcon, stepState } from './status';
import type { StepState } from './status';

const SUB_STATE: Record<Substep['status'], StepState> = { success: 'done', running: 'running', failed: 'failed', pending: 'waiting' };

interface Lane { key: string; label: string; steps: string[]; stop?: boolean; none?: boolean }

export function SwitchLanes({ run, step, index, subs, now }: { run: BuildHistoryEntry; step: RunStep; index: number; subs: Substep[]; now: number }) {
  const g = step.gate ?? {};
  const decided = !!step.path;
  const lanes: Lane[] = (g.paths ?? []).map((p) => ({ key: p.when, label: p.when, steps: p.steps }));
  const o = g.otherwise ?? 'stop';
  lanes.push(o === 'stop' ? { key: 'otherwise', label: 'Otherwise', steps: [], stop: true }
    : o === 'continue' ? { key: 'otherwise', label: 'Otherwise', steps: [], none: true }
      : { key: 'otherwise', label: 'Otherwise', steps: o.steps });
  // What the taken path ran: this step's own substeps ("6.1", "6.2"), one level down.
  const prefix = `${index + 1}.`;
  const ran = subs.filter((s) => s.path.startsWith(prefix) && !s.path.slice(prefix.length).includes('.'));
  const state = stepState(step, run);

  return (
    <Card pad={false} className="p-3.5">
      <div className="mb-3 flex flex-wrap items-baseline gap-x-2.5 gap-y-1 px-0.5">
        <StepIcon state={state} size={16} className="self-center" />
        <b className="text-[14px] font-semibold">{step.name}</b>
        <span className="min-w-0 truncate text-[12.5px] text-fg-3">
          on <code className="font-mono text-[12px] text-fg-2">{g.value || '—'}</code>
          {decided && <> · took <span className="text-fg">{step.path === 'otherwise' ? 'otherwise' : step.path}</span></>}
        </span>
        <span className="ml-auto font-mono text-[11.5px] text-fg-3">{String(index + 1).padStart(2, '0')}</span>
      </div>
      <div className="grid gap-2" style={{ gridTemplateColumns: `repeat(${Math.min(lanes.length, 4)}, minmax(0, 1fr))` }}>
        {lanes.map((l) => {
          const taken = decided && step.path === l.key;
          const other = decided && !taken;
          return (
            <div key={l.key} className={cx('min-w-0 rounded-box border p-2', taken ? 'border-primary-line bg-[color-mix(in_srgb,var(--primary)_6%,var(--surface-2))]' : 'border-line bg-surface-2', other && 'opacity-55')}>
              <div className={cx('mb-1.5 flex items-center gap-1.5 px-1 font-mono text-[10.5px] uppercase tracking-[0.08em]', taken ? 'text-primary-hi' : 'text-fg-3')}>
                <Split className="size-3 shrink-0" aria-hidden="true" />
                <span className="truncate">{l.label}</span>
                {decided && <span className="shrink-0">· {taken ? 'taken' : 'not taken'}</span>}
              </div>
              <ul className="flex flex-col gap-1">
                {l.stop && (
                  <li className="flex items-center gap-2 rounded-[6px] bg-surface px-2 py-1.5 text-[12.5px] text-fg-2"><CircleX className="size-4 shrink-0 text-fg-3" />Stop the run</li>
                )}
                {l.none && <li className="px-2 py-1.5 text-[12.5px] text-fg-3">Go on, with no steps</li>}
                {!l.stop && !l.none && l.steps.length === 0 && <li className="px-2 py-1.5 text-[12.5px] text-fg-3">No steps</li>}
                {l.steps.map((name, i) => {
                  const r = taken ? ran[i] : undefined;
                  const st: StepState = r ? SUB_STATE[r.status] : taken && state === 'done' ? 'done' : 'waiting';
                  const took = r?.startedAt ? (r.endedAt ?? (r.status === 'running' ? now : null)) : null;
                  return (
                    <li key={`${i}-${name}`} className="flex min-w-0 items-center gap-2 rounded-[6px] bg-surface px-2 py-1.5 text-[12.5px]">
                      <StepIcon state={st} size={15} />
                      <span className={cx('min-w-0 flex-1 truncate', taken ? 'text-fg' : 'text-fg-2')}>{r?.name ?? name}</span>
                      <span className="shrink-0 font-mono text-[11px] text-fg-3">{formatDurationCompact(took && r?.startedAt ? took - r.startedAt : null)}</span>
                    </li>
                  );
                })}
              </ul>
            </div>
          );
        })}
      </div>
    </Card>
  );
}
