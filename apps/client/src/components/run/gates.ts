/** Which steps wait for a person, and what a run is waiting at (2.2.0, f189). */
import type { BuildHistoryEntry, RunStep } from '../../types/build';

/** The steps a run waits at for a person (2.2.0): an approval, or one that asks something. */
export const GATE_TYPES = ['approval', 'confirm', 'choice', 'mfa', 'passkey'] as const;
export type GateType = (typeof GATE_TYPES)[number];
export const isGate = (t: string | undefined): t is GateType => !!t && (GATE_TYPES as readonly string[]).includes(t);

/** What a run is waiting at, if it is waiting on a person. */
export function waitingAt(b: Pick<BuildHistoryEntry, 'status' | 'steps' | 'activeStep'>): RunStep | undefined {
  if (b.status !== 'paused') return undefined;
  return b.steps.find((s) => isGate(s.type) && s.status !== 'success' && s.status !== 'skipped' && (b.activeStep === s.name || !b.activeStep));
}

/** "Waiting for approval at Approve" / "Waiting for you at Type to go on". */
export const waitingText = (b: Pick<BuildHistoryEntry, 'status' | 'steps' | 'activeStep'>) => {
  const g = waitingAt(b);
  return g && g.type !== 'approval' ? `Waiting for you at ${g.name}` : `Waiting for approval at ${b.activeStep ?? 'a gate'}`;
};
