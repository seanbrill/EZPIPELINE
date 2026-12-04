/**
 * Where a group lives now (R3, f158): on Pipelines, not a page of its own.
 * `/pipelines?group=X` shows that group unfolded with the others hidden;
 * a settings tab opens the group's drawer over it (R4, f159).
 */
export type GroupTab = 'environment' | 'resources' | 'auto-deploy' | 'credentials' | 'environments' | 'general';

export function groupUrl(group: string, tab?: GroupTab | null): string {
  const q = new URLSearchParams({ group });
  if (tab) q.set('settings', tab);
  return `/pipelines?${q.toString()}`;
}
