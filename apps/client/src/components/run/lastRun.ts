/** A pipeline's last run in a few words (2.1.0, f178, f179): for its row and the Run a pipeline modal. */
import type { BuildHistoryEntry } from '../../types/build';
import { runState, stepState } from './status';
import { waitingText } from './gates';
import type { RunState, StepState } from './status';
import { stepStates } from './model';
import { onDemand } from '../../helpers/anytime';

/** The last run in a few words, in its colour. */
export function lastRunLine(r: BuildHistoryEntry | undefined): { state: RunState | null; text: string; tone: string; progress?: string; title?: string } {
  if (!r) return { state: null, text: 'Never run', tone: 'text-fg-3' };
  const state = runState(r);
  // Waiting for the computer it runs on (2.4.0, f201 ②).
  if (r.runner?.waitingSince && r.status === 'running') return { state, text: `Waiting for ${r.runner.name}`, tone: 'text-warn', title: r.runner.why };
  const steps = r.steps.filter((s) => !onDemand(s));
  const done = stepStates(r).filter((s) => s === 'done' || s === 'running' || s === 'approval').length;
  switch (state) {
    case 'running': {
      const cur = steps.find((s) => s.status === 'running');
      return { state, text: cur ? `Running · ${cur.name}` : 'Running', tone: 'text-run', progress: `${done}/${steps.length}` };
    }
    case 'starting': return { state, text: 'Starting…', tone: 'text-run' };
    case 'queued': return { state, text: 'Queued', tone: 'text-fg-3' };
    case 'approval': return { state, text: waitingText(r).replace(/^Waiting for (approval|you) at/, 'Waiting at'), tone: 'text-warn', progress: `${done}/${steps.length}` };
    case 'failed': {
      const f = steps.find((s) => stepState(s, r) === 'failed' && !s.continueOnError);
      return { state, text: f ? `Failed at ${f.name}` : 'Failed', tone: 'text-fail', title: r.error ?? undefined };
    }
    case 'warning': return { state, text: 'Succeeded, with steps allowed to fail', tone: 'text-warn' };
    case 'aborted': return { state, text: 'Cancelled', tone: 'text-fg-3' };
    default: return { state, text: 'Succeeded', tone: 'text-fg-2' };
  }
}

export function stateIcon(state: RunState | null): StepState {
  return !state ? 'waiting' : state === 'success' || state === 'warning' ? 'done' : state === 'failed' ? 'failed'
    : state === 'approval' ? 'approval' : state === 'aborted' ? 'aborted' : state === 'queued' ? 'waiting' : 'running';
}
