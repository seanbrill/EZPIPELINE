/**
 * Environments (2.1.0, design f180): everywhere's list and each group's own,
 * loaded once per session and shared by every tag, filter and picker.
 *
 * A pipeline in a group sees its groups' environments first, nearest first,
 * then everywhere's; the nearest colour wins. A name no list has still shows,
 * grey, so a tag never disappears.
 */
import { useEffect, useSyncExternalStore } from 'react';
import { api } from '../lib/api';
import { useAuth } from '../contexts/AuthContext';

export interface EnvRow { scope: string; name: string; color: string }
export interface EnvData {
  everywhere: (EnvRow & { pipelines: number })[];
  groups: Record<string, EnvRow[]>;
  unlisted: { name: string; pipelines: number; groups: string[] }[];
  palette: string[];
}

/** The palette, as the design draws it (f180): the 400s, bright enough on the dark surfaces. */
export const ENV_PALETTE: { id: string; label: string; hex: string }[] = [
  { id: 'emerald', label: 'Emerald', hex: '#34d399' },
  { id: 'teal', label: 'Teal', hex: '#2dd4bf' },
  { id: 'cyan', label: 'Cyan', hex: '#22d3ee' },
  { id: 'blue', label: 'Blue', hex: '#60a5fa' },
  { id: 'violet', label: 'Violet', hex: '#a78bfa' },
  { id: 'pink', label: 'Pink', hex: '#f472b6' },
  { id: 'rose', label: 'Red', hex: '#fb7185' },
  { id: 'orange', label: 'Orange', hex: '#fb923c' },
  { id: 'amber', label: 'Amber', hex: '#fbbf24' },
  { id: 'slate', label: 'Slate', hex: '#94a3b8' },
];
export const colorHex = (c: string | null | undefined) => (!c ? null : c.startsWith('#') ? c : ENV_PALETTE.find((p) => p.id === c)?.hex ?? null);
export const colorLabel = (c: string) => (c.startsWith('#') ? c : ENV_PALETTE.find((p) => p.id === c)?.label ?? c);

let data: EnvData | null = null;
let loadedFor: string | null = null;
let loading: Promise<void> | null = null;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((f) => f());
const subscribe = (f: () => void) => { listeners.add(f); return () => { listeners.delete(f); }; };
const snapshot = () => data;

export function setEnvironments(d: EnvData) { data = d; emit(); }
export async function reloadEnvironments() {
  loading = api<EnvData>('/environments').then(setEnvironments).catch(() => { /* tags stay grey */ }).finally(() => { loading = null; });
  return loading;
}

export function useEnvironments(): EnvData | null {
  const { user, isAuthenticated } = useAuth();
  const d = useSyncExternalStore(subscribe, snapshot);
  useEffect(() => {
    if (!isAuthenticated || !user || loadedFor === user || loading) return;
    loadedFor = user;
    void reloadEnvironments();
  }, [isAuthenticated, user]);
  return d;
}

const lower = (s: string) => s.toLowerCase();
/** A group and the groups it is in, nearest first, then everywhere (''). */
export function scopesOf(group: string | undefined | null): string[] {
  const parts = (group ?? '').split('/').filter(Boolean);
  return [...parts.map((_, i) => parts.slice(0, parts.length - i).join('/')), ''];
}
function rowsAt(d: EnvData, scope: string): EnvRow[] { return scope ? d.groups[scope] ?? [] : d.everywhere; }

/** The colour an environment wears in a group: the nearest one set. */
export function resolveEnv(d: EnvData | null, name: string, group?: string | null): { color: string | null; scope: string | null } {
  if (!d) return { color: null, scope: null };
  for (const s of scopesOf(group)) {
    const r = rowsAt(d, s).find((x) => lower(x.name) === lower(name));
    if (r) return { color: r.color, scope: s };
  }
  return { color: null, scope: null };
}

/**
 * What a pipeline in `group` can pick: each scope's names, nearest first, a
 * name shown once (where it is nearest). Everywhere's last.
 */
export function envChoices(d: EnvData | null, group?: string | null): { scope: string; items: EnvRow[] }[] {
  if (!d) return [];
  const seen = new Set<string>();
  const out: { scope: string; items: EnvRow[] }[] = [];
  const scopes = scopesOf(group);
  // A group's row for a name known further up only colours it: it is listed with the scope that added it.
  const addedAt = (name: string) => [...scopes].reverse().find((s) => rowsAt(d, s).some((r) => lower(r.name) === lower(name)));
  for (const s of scopes) {
    const items = rowsAt(d, s).filter((r) => addedAt(r.name) === s && !seen.has(lower(r.name)))
      .map((r) => ({ ...r, color: resolveEnv(d, r.name, group).color ?? r.color }));
    items.forEach((r) => seen.add(lower(r.name)));
    if (items.length) out.push({ scope: s, items });
  }
  // Nearest group first, everywhere last.
  return out;
}

/** Every name known anywhere, for filters across groups. */
export function allEnvNames(d: EnvData | null, worn: string[] = []): string[] {
  const m = new Map<string, string>();
  for (const r of d?.everywhere ?? []) m.set(lower(r.name), r.name);
  for (const rows of Object.values(d?.groups ?? {})) for (const r of rows) if (!m.has(lower(r.name))) m.set(lower(r.name), r.name);
  for (const w of worn) if (w && !m.has(lower(w))) m.set(lower(w), w);
  return [...m.values()].sort((a, b) => a.localeCompare(b));
}
