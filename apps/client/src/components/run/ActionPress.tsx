/**
 * An action step's button, across the foot of its tile (2.4.5, f206), as 1.x
 * drew it: green when it can be pressed; otherwise drawn, disabled, and saying
 * why on hover. aria-disabled rather than disabled while it waits, so the
 * reason still shows on hover (a disabled button gets no mouse events).
 *
 * Pressing it does not open the step: the tile around it is a button too.
 * `again`: an action the run already did by itself (`auto: true`).
 */
import { useState } from 'react';
import type { SyntheticEvent } from 'react';
import { Clock, Loader2, Zap } from 'lucide-react';
import type { BuildHistoryEntry } from '../../types/build';
import { useLive } from '../../contexts/LiveContext';
import { pressState } from '../../helpers/anytime';
import { cx } from '../ui/cx';
import { useRunActions } from './useRunActions';

export function ActionPress({ run, index, again }: { run: BuildHistoryEntry; index: number; again?: boolean }) {
  const { history, pipelines } = useLive();
  const actions = useRunActions();
  const [busy, setBusy] = useState(false);
  const step = run.steps[index];
  const pipeline = pipelines.find((p) => p.id === run.pipelineId);
  // Pressing takes the same permission as running the pipeline; without it there is nothing to press.
  if (!step || pipeline?.permissions?.canRun === false) return null;
  const st = pressState(run, index, history.filter((h) => h.pipelineId === run.pipelineId && h.buildNumber > run.buildNumber));
  const ready = st.kind === 'ready';
  const stop = (e: SyntheticEvent) => e.stopPropagation();
  const press = async (e: SyntheticEvent) => {
    stop(e);
    if (!ready || busy) return;
    setBusy(true);
    try { await actions.press(run, step.name, step.confirm === true); } finally { setBusy(false); }
  };
  const label = busy ? 'Running…' : ready ? (again ? 'Run again' : 'Run it') : st.kind === 'waiting' ? 'Waiting' : st.kind === 'empty' ? 'Nothing to do' : 'Not this run';
  return (
    <button type="button" onClick={(e) => void press(e)} onKeyDown={stop}
      aria-disabled={!ready || undefined} disabled={busy}
      aria-label={`${step.name}: ${ready ? (again ? 'run it again' : 'run it') : st.why}`}
      title={st.why ?? `${again ? 'Again: ' : ''}${st.does}${step.description ? `\n\n${step.description}` : ''}${step.confirm ? '\n\nAsks first.' : ''}`}
      className={cx('relative z-[1] mb-2.5 flex h-7 w-full items-center justify-center gap-1.5 rounded-[6px] border text-[12.5px] font-medium outline-none transition-colors focus-visible:ring-2 focus-visible:ring-primary/50 [&>svg]:size-3.5 [&>svg]:shrink-0',
        ready && !again && 'border-primary-line bg-primary-soft text-primary-hi shadow-[0_0_0_3px_color-mix(in_srgb,var(--primary)_12%,transparent)] hover:brightness-125',
        ready && again && 'border-line-2 bg-surface-3 text-fg-2 hover:border-line-3 hover:text-fg',
        !ready && st.kind !== 'empty' && 'cursor-help border-warn-line bg-warn-soft text-warn',
        st.kind === 'empty' && 'cursor-help border-line bg-surface-2 text-fg-3',
        busy && 'cursor-progress')}>
      {busy ? <Loader2 className="motion-safe:animate-spin" /> : ready ? <Zap /> : <Clock />}
      <span className="truncate">{label}</span>
    </button>
  );
}
