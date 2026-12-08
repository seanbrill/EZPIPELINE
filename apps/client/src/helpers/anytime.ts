/**
 * Action steps (`type: action`, 2.4.5, f206): a button on the run, drawn as
 * its own tile again, or, with `auto: true`, done by the run when it gets
 * there. Whether the button can be pressed, and why not, is worked out here
 * so the tile and ⋯ › Actions say the same thing.
 */
import type { BuildHistoryEntry } from '../types/build';

interface StepLike { type?: string; auto?: boolean }

/** An action that waits for a press: not part of the run's progress (a closed block's bar, its n/m). */
export const onDemand = (s: StepLike) => s.type === 'action' && s.auto !== true;

/**
 * ready; waiting (the run is still going, and a step above it has not succeeded yet); blocked (the
 * run is over, and a step above it did not succeed, so never on this run); superseded (a newer run);
 * empty (nothing to do).
 */
export type PressKind = 'ready' | 'waiting' | 'blocked' | 'superseded' | 'empty';

export interface PressState {
  kind: PressKind;
  /** Why it cannot be pressed, said on hover; null when it can. */
  why: string | null;
  /** What it does, in order: "notify, then run-pipeline". */
  does: string;
}

/**
 * Whether step `index` of `run` (an action) can be pressed now. `newer`: this
 * pipeline's runs after it, any order.
 *
 *  - requirePriorSteps: every step above it (not an action) has succeeded.
 *  - requireLatestBuild: no newer run, or, with requireLatestBuildUntilStep,
 *    no newer run that has REACHED that step (any status but pending): a new
 *    run existing is not what makes this one's button wrong, the new run
 *    having got far enough to change what it acts on is.
 */
export function pressState(run: BuildHistoryEntry, index: number, newer: BuildHistoryEntry[]): PressState {
  const s = run.steps[index];
  const chain = s?.actions ?? [];
  const does = chain.map((a) => String(a.do)).join(', then ');
  if (!s || !chain.length) return { kind: 'empty', why: 'It has nothing to do yet: write what it does under actions: in its YAML.', does };
  if (s.requirePriorSteps) {
    const before = run.steps.slice(0, index).find((x) => x.type !== 'action' && x.status !== 'success');
    if (before) {
      const live = run.status === 'running' || run.status === 'paused';
      const going = live && (before.status === 'running' || before.status === 'pending');
      const what = before.status === 'skipped' ? 'was skipped' : before.status === 'pending' ? 'did not run' : 'did not';
      return {
        kind: going ? 'waiting' : 'blocked',
        why: going
          ? `Waits for “${before.name}” to succeed first.`
          : `Needs every step above it to succeed, and on this run “${before.name}” ${what}.`,
        does,
      };
    }
  }
  if (s.requireLatestBuild) {
    const until = s.requireLatestBuildUntilStep?.trim();
    const by = [...newer].sort((a, b) => a.buildNumber - b.buildNumber)
      .find((b) => !until || (b.steps ?? []).some((x) => x.name === until && x.status !== 'pending'));
    if (by) {
      return {
        kind: 'superseded',
        why: until
          ? `A newer run, #${by.buildNumber}, has reached “${until}”, so this would not act on this run. Press it on the newest run.`
          : `There is a newer run, #${by.buildNumber}. This acts on what is current, so press it on the newest run.`,
        does,
      };
    }
  }
  return { kind: 'ready', why: null, does };
}
