/**
 * Starred groups and pipelines (Phase 14, f168): the sidebar lists them where
 * the groups used to be. Kept per user on the server (/me/state "starred"),
 * so they follow you to another browser and the desktop app.
 *
 * One store for the whole app: starring in a group header shows in the
 * sidebar at once. The list's order is the sidebar's: a new star goes to the
 * bottom, and the sidebar can be dragged into another order (2.4.5, f205).
 */
import { useCallback, useEffect, useSyncExternalStore } from 'react';
import { api } from '../lib/api';
import { useAuth } from '../contexts/AuthContext';
import { reorderStars } from '../helpers/starOrder';

export type StarKind = 'group' | 'pipeline';
export interface Star { kind: StarKind; id: string }

let stars: Star[] = [];
let loadedFor: string | null = null;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((f) => f());
const subscribe = (f: () => void) => { listeners.add(f); return () => { listeners.delete(f); }; };
const snapshot = () => stars;

const valid = (v: unknown): v is Star =>
  !!v && typeof v === 'object' && ((v as Star).kind === 'group' || (v as Star).kind === 'pipeline') && typeof (v as Star).id === 'string';

function save() {
  void api('/me/state/starred', { method: 'PUT', body: { value: stars } }).catch(() => {});
}

export function useStarred() {
  const { user, isAuthenticated } = useAuth();
  const list = useSyncExternalStore(subscribe, snapshot);

  useEffect(() => {
    if (!isAuthenticated || !user || loadedFor === user) return;
    loadedFor = user;
    stars = [];
    emit();
    api<{ state: Record<string, unknown> }>('/me/state')
      .then((r) => { const v = r.state.starred; stars = Array.isArray(v) ? v.filter(valid) : []; emit(); })
      .catch(() => { loadedFor = null; });
  }, [isAuthenticated, user]);

  const isStarred = useCallback((kind: StarKind, id: string) => list.some((s) => s.kind === kind && s.id === id), [list]);
  const toggle = useCallback((kind: StarKind, id: string) => {
    stars = stars.some((s) => s.kind === kind && s.id === id) ? stars.filter((s) => !(s.kind === kind && s.id === id)) : [...stars, { kind, id }];
    emit();
    save();
  }, []);
  /** After a rename: the star moves with the group (and the groups inside it). */
  const rename = useCallback((from: string, to: string | null) => {
    const next = stars.flatMap((s) => {
      if (s.kind !== 'group' || (s.id !== from && !s.id.startsWith(`${from}/`))) return [s];
      return to === null ? [] : [{ ...s, id: to + s.id.slice(from.length) }];
    });
    if (next.length === stars.length && next.every((s, i) => s === stars[i])) return;
    stars = next;
    emit();
    save();
  }, []);
  /** The sidebar's new order (f205), by starKey; stars it does not show keep their places. */
  const reorder = useCallback((shown: string[]) => {
    const next = reorderStars(stars, shown);
    if (next.every((s, i) => s === stars[i])) return;
    stars = next;
    emit();
    save();
  }, []);
  return { stars: list, isStarred, toggle, rename, reorder };
}
