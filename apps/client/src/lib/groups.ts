/** Group paths, for pickers that take several (2.1.0, f181). '' is Ungrouped. */
export const UNGROUPED = '';

/** A group and every group inside it. */
export const underOf = (all: string[], g: string) => (g === UNGROUPED ? [UNGROUPED] : all.filter((x) => x === g || x.startsWith(`${g}/`)));

export function groupsLabel(all: string[], value: string[] | null): string {
  if (value === null) return 'All';
  if (value.length === 0) return 'None';
  const set = new Set(value);
  // The outermost groups picked whole.
  const roots = all.filter((g) => underOf(all, g).every((x) => set.has(x)) && !(g.includes('/') && underOf(all, g.split('/').slice(0, -1).join('/')).every((x) => set.has(x))));
  const names = roots.map((g) => (g === UNGROUPED ? 'Ungrouped' : g.split('/').join(' / ')));
  const partial = value.filter((g) => !roots.some((r) => underOf(all, r).includes(g)));
  const n = names.length + partial.length;
  return n <= 2 ? [...names, ...partial.map((g) => g || 'Ungrouped')].join(', ') : `${n} groups`;
}
