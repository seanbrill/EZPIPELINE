/**
 * Small pieces of a run used across pages: who or what started it, and the
 * commit it carries. (The run row and card that lived here became the shared
 * PipelineBlock, R2 f157.)
 */
import type { BuildHistoryEntry } from '../../types/build';
import { useLive } from '../../contexts/LiveContext';

/** The commit a run carries: its own record, or what a watch resolved for its sha. */
export function useRunCommit(r: BuildHistoryEntry | undefined) {
  const { resolved } = useLive();
  if (!r) return null;
  const c = r.commits?.[0];
  if (c) return c;
  if (r.commitSha && resolved[r.commitSha]) return resolved[r.commitSha];
  return null;
}
