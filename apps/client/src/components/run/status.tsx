/**
 * Run and step status: the words, the colours and the icons, defined once.
 *
 * A run's status as the server writes it is not always what a person needs to
 * read. "paused" is a run waiting on somebody, so it reads "Needs you"; a
 * "failed" run whose only failures were allowed to fail (continueOnError) is a
 * "Warning", not a red row.
 */
import { Check, Minus, ShieldAlert, X } from 'lucide-react';
import type { BuildHistoryEntry, RunStep } from '../../types/build';
import { isGate } from './gates';
import { Badge } from '../ui/Badge';
import type { Tone } from '../ui/Badge';
import { cx } from '../ui/cx';

export type RunState = 'queued' | 'starting' | 'running' | 'approval' | 'success' | 'warning' | 'failed' | 'aborted';
export type StepState = 'done' | 'running' | 'failed' | 'approval' | 'waiting' | 'aborted' | 'skipped';

export function runState(b: Pick<BuildHistoryEntry, 'status' | 'steps'> & Partial<Pick<BuildHistoryEntry, 'runner'>>): RunState {
  switch (b.status) {
    case 'running':
      // Waiting for the computer it runs on (2.4.0, f201 ②): nothing runs yet.
      if (b.runner?.waitingSince) return 'queued';
      return b.steps.some((s) => s.status !== 'pending') ? 'running' : 'starting';
    case 'paused':
      return 'approval';
    case 'success':
      return 'success';
    case 'aborted':
      return 'aborted';
    case 'failed':
    case 'error': {
      const failed = b.steps.filter((s) => s.status === 'failed' || s.status === 'error');
      return failed.length > 0 && failed.every((s) => s.continueOnError) ? 'warning' : 'failed';
    }
    default:
      return 'queued';
  }
}

export function stepState(s: RunStep, run?: Pick<BuildHistoryEntry, 'status' | 'activeStep'>): StepState {
  // A gate the run is parked on is not "waiting" or "running": it is waiting on you.
  // The server marks it running while it waits, so this comes before the status.
  if (run?.status === 'paused' && isGate(s.type) && s.status !== 'success' && (run.activeStep === s.name || !run.activeStep)) return 'approval';
  // A step still marked running in a run that has ended is where it stopped (the
  // server went down under it, or it was cancelled): it is not running any more.
  if (s.status === 'running' && run && ['success', 'failed', 'error', 'aborted'].includes(run.status)) return run.status === 'aborted' ? 'aborted' : 'failed';
  switch (s.status) {
    case 'success':
      return 'done';
    case 'running':
      return 'running';
    case 'failed':
    case 'error':
      return 'failed';
    case 'aborted':
      return 'aborted';
    case 'skipped':
      return 'skipped';
    default:
      // A gate the run is parked on is not "waiting", it is waiting on you.
      if (run?.status === 'paused' && isGate(s.type) && (run.activeStep === s.name || !run.activeStep)) return 'approval';
      return 'waiting';
  }
}

export const RUN_LABEL: Record<RunState, string> = {
  queued: 'Queued',
  starting: 'Starting',
  running: 'Running',
  approval: 'Needs you',
  success: 'Succeeded',
  warning: 'Warning',
  failed: 'Failed',
  aborted: 'Cancelled',
};

export const RUN_TONE: Record<RunState, Tone> = {
  queued: 'neutral',
  starting: 'run',
  running: 'run',
  approval: 'warn',
  success: 'ok',
  warning: 'warn',
  failed: 'fail',
  aborted: 'neutral',
};

export function RunStatusBadge({ state, children }: { state: RunState; children?: React.ReactNode }) {
  return (
    <Badge tone={RUN_TONE[state]} dot live={state === 'running' || state === 'starting'}>
      {children ?? RUN_LABEL[state]}
    </Badge>
  );
}

/** The colour of a bar segment, a tile's bottom edge, a minimap cell. */
/** A pipeline's last run as one dot (folded groups, the sidebar's starred list). */
export const runDot = (s: RunState | null) => (s === 'failed' ? 'bg-fail' : s === 'approval' || s === 'warning' ? 'bg-warn' : s === 'running' || s === 'starting' ? 'bg-run' : s ? 'bg-primary' : 'border border-dashed border-line-3');

export const STEP_FILL: Record<StepState, string> = {
  done: 'bg-primary',
  running: 'bg-run',
  failed: 'bg-fail',
  approval: 'bg-warn',
  waiting: 'bg-surface-3',
  aborted: 'bg-line-3',
  skipped: 'bg-line-2',
};

/** The 16–18px round icon at the top of a step tile (f66). */
/** `label` replaces the screen-reader text, for a mark whose state has a better name than the default. */
export function StepIcon({ state, size = 18, className, label }: { state: StepState; size?: number; className?: string; label?: string }) {
  const box = { width: size, height: size };
  const glyph = Math.round(size * 0.62);
  switch (state) {
    case 'done':
      return (
        <span style={box} className={cx('grid shrink-0 place-items-center rounded-full bg-primary text-primary-ink', className)}>
          <Check strokeWidth={3.2} style={{ width: glyph, height: glyph }} />
          <span className="sr-only">{label ?? 'Done'}</span>
        </span>
      );
    case 'failed':
      return (
        <span style={box} className={cx('grid shrink-0 place-items-center rounded-full bg-fail text-[#2a0a10]', className)}>
          <X strokeWidth={3.2} style={{ width: glyph, height: glyph }} />
          <span className="sr-only">{label ?? 'Failed'}</span>
        </span>
      );
    case 'running':
      return (
        <span style={box} className={cx('shrink-0 rounded-full border-2 border-run-line border-t-run border-r-run motion-safe:animate-spin', className)}>
          <span className="sr-only">{label ?? 'Running'}</span>
        </span>
      );
    case 'approval':
      return (
        <span style={box} className={cx('grid shrink-0 place-items-center text-warn', className)}>
          <ShieldAlert style={{ width: size, height: size }} />
          <span className="sr-only">{label ?? 'Waiting for approval'}</span>
        </span>
      );
    case 'aborted':
    case 'skipped':
      return (
        <span style={box} className={cx('grid shrink-0 place-items-center rounded-full bg-line-2 text-fg-3', className)}>
          <Minus strokeWidth={3} style={{ width: glyph, height: glyph }} />
          <span className="sr-only">{label ?? (state === 'aborted' ? 'Cancelled' : 'Skipped')}</span>
        </span>
      );
    default:
      return (
        <span style={box} className={cx('shrink-0 rounded-full border-[1.5px] border-line-3', className)}>
          <span className="sr-only">{label ?? 'Waiting'}</span>
        </span>
      );
  }
}

/** The round state mark beside the name. */
export function StateMark({ state }: { state: RunState | null }) {
  const s: StepState = !state ? 'waiting' : state === 'success' ? 'done' : state === 'warning' ? 'done' : state === 'failed' ? 'failed'
    : state === 'approval' ? 'approval' : state === 'aborted' ? 'aborted' : state === 'queued' ? 'waiting' : 'running';
  return <StepIcon state={s} size={18} label={state ? undefined : 'Never run'} className={cx('md:mt-0.5 md:self-start', state === 'warning' && '!bg-warn')} />;
}

export type TriggerKind = 'auto' | 'schedule' | 'person' | 'assistant' | 'api' | 'mcp';

/** The Runs filter's choices (2.1.0, f181), in its order. */
export const TRIGGERS: { id: TriggerKind; label: string }[] = [
  { id: 'person', label: 'A person, in the app' },
  { id: 'auto', label: 'Git watch' },
  { id: 'schedule', label: 'Schedule' },
  { id: 'assistant', label: 'The assistant' },
  { id: 'api', label: 'An API token' },
  { id: 'mcp', label: 'An agent, over MCP' },
];

/**
 * Who or what started this run: a watch, a schedule, or a person, and how
 * that person did it (2.1.0): in the app, from the assistant's Run it, with an
 * API token or through an agent over MCP. Runs from before 2.1 read a person.
 */
export function triggerOf(triggeredBy: string | undefined, via?: string, viaLabel?: string): { kind: TriggerKind; label: string; who?: string } {
  const t = (triggeredBy ?? '').trim();
  if (/^git watch/i.test(t)) return { kind: 'auto', label: 'auto' };
  if (/^schedule/i.test(t)) return { kind: 'schedule', label: 'schedule' };
  const who = !t || t === 'manual' ? undefined : t;
  if (via === 'assistant') return { kind: 'assistant', label: 'assistant', who };
  if (via === 'api') return { kind: 'api', label: viaLabel ? `api · ${viaLabel}` : 'api', who };
  if (via === 'mcp') return { kind: 'mcp', label: viaLabel ? `agent · ${viaLabel}` : 'agent', who };
  return { kind: 'person', label: who ?? 'manual', who };
}
