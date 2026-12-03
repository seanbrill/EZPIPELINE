/**
 * What each group shares with its pipelines (GET /groups/summary), for the
 * group headers on Pipelines (R3, f158). Counts only. Fetched again when the
 * pipeline list changes, and by `reload` after a group is made or changed.
 */
import { useCallback, useEffect, useState } from 'react';
import { api } from '../../lib/api';
import { useLive } from '../../contexts/LiveContext';

export interface GroupSummary {
  group: string;
  /** On disk with no pipeline in it yet. */
  empty: boolean;
  variables: number;
  files: number;
  /** The branches its pipelines' watches follow. */
  watches: string[];
  /** How many watches, paused ones included. */
  watchCount: number;
  credentials: number;
  canWrite: boolean;
}

export function useGroupSummary() {
  const { pipelines } = useLive();
  const [groups, setGroups] = useState<GroupSummary[] | null>(null);
  const reload = useCallback(() => {
    api<{ groups: GroupSummary[] }>('/groups/summary').then((r) => setGroups(r.groups)).catch(() => setGroups((g) => g ?? []));
  }, []);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(reload, [reload, pipelines.length, pipelines.map((p) => p.group).join('|')]);
  return { groups, reload };
}
