/**
 * The order of what you starred (2.4.5, f205): the sidebar's Starred list is
 * dragged into your own order, or moved with Option/Alt+↑ ↓.
 *
 * The sidebar shows only the stars it can draw (a pipeline you cannot see is
 * left out), so a new order is for those; the others keep their places.
 */
export interface StarLike { kind: 'group' | 'pipeline'; id: string }

/** A star's key in the sidebar: g:<group path> or p:<pipeline id>. */
export const starKey = (s: StarLike) => `${s.kind === 'group' ? 'g' : 'p'}:${s.id}`;

/**
 * The stars, with those named in `shown` put in that order, in the places
 * stars named there had. A key no star has is ignored; a star not named stays.
 */
export function reorderStars<T extends StarLike>(stars: T[], shown: string[]): T[] {
  const byKey = new Map(stars.map((s) => [starKey(s), s]));
  const want = [...new Set(shown)].filter((k) => byKey.has(k));
  const named = new Set(want);
  const out = [...stars];
  let n = 0;
  stars.forEach((s, i) => { if (named.has(starKey(s))) out[i] = byKey.get(want[n++])!; });
  return out;
}

/**
 * While dragging: `held` moved to where `over` is, before it when coming
 * from below and after it when coming from above, so the row under the
 * pointer after the move is the one held, and it does not swing back.
 */
export function moveOver(order: string[], held: string, over: string): string[] {
  const from = order.indexOf(held), to = order.indexOf(over);
  if (from < 0 || to < 0 || from === to) return order;
  const next = order.filter((k) => k !== held);
  next.splice(next.indexOf(over) + (from < to ? 1 : 0), 0, held);
  return next;
}

/** One place up (-1) or down (1); at either end, as it was. */
export function moveBy(order: string[], key: string, by: -1 | 1): string[] {
  const i = order.indexOf(key), j = i + by;
  if (i < 0 || j < 0 || j >= order.length) return order;
  const next = [...order];
  [next[i], next[j]] = [next[j], next[i]];
  return next;
}
