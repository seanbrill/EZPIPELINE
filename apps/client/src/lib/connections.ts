/**
 * Connections (2.1.0, design f185): the list the desktop app keeps, shared by the tag, Manage
 * connections and ⌘K (components/shell/Connections.tsx). Undefined bridge: not in the app, or
 * an app before 2.1.0.
 */
import { useSyncExternalStore } from 'react';
import { desktop, desktopMac, type Connection, type ConnectionsView } from './desktop';

export const bridge = desktop?.connections;
/** This app has connections (2.1.0 and later). */
export const hasConnections = !!bridge;

// One list for the tag and the window, from the app; anything that changes it hands back the new one.
let last: ConnectionsView | null = null;
const subs = new Set<() => void>();
export const put = (v: ConnectionsView | null | undefined) => { if (v && Array.isArray(v.list)) { last = v; subs.forEach((f) => f()); } };
const subscribe = (f: () => void) => { subs.add(f); return () => { subs.delete(f); }; };
export const refreshConnections = () => { void bridge?.list().then(put).catch(() => {}); };
export const useConnections = () => useSyncExternalStore(subscribe, () => last);

export const OPEN = 'ezp:manage-connections';
/** Open Manage connections (add: with the address field ready). */
export const openConnections = (add = false) => window.dispatchEvent(new CustomEvent(OPEN, { detail: { add } }));
/** Show another connection: the window loads it. */
export const switchConnection = (id: string) => { void bridge?.switchTo(id); };

const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`;
export const shortcut = (i: number) => (i < 9 ? `${desktopMac ? '⌘' : 'Ctrl+'}${i + 1}` : undefined);
const day = (iso: string) => {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? null : d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
};

/** What runs and waits there, when it is known. */
function going(c: Connection) {
  return [c.waiting ? `${c.waiting} waiting for you` : null, c.running ? `${c.running} running` : null].filter(Boolean) as string[];
}

/** The line under a connection's name in the tag's menu (f185). */
export function connectionLine(c: Connection, keepLocal: boolean) {
  if (c.kind === 'local') {
    if (!c.reachable) return [c.how?.replace(/^(In a container) on .+$/, '$1'), keepLocal ? 'starting' : 'stopped while you look at another'].filter(Boolean).join(' · ');
    // "In a container", without the engine: the line is short (Manage connections names it).
    const how = c.how?.replace(/^(In a container) on .+$/, '$1');
    return [how, c.pipelines != null ? plural(c.pipelines, 'pipeline') : null, ...going(c)].filter(Boolean).join(' · ');
  }
  if (!c.reachable) return ['Not reachable', c.lastSeen && day(c.lastSeen) ? `last seen ${day(c.lastSeen)}` : null].filter(Boolean).join(' · ');
  return [c.host, ...going(c)].join(' · ');
}

export type Tone = 'ok' | 'warn' | 'off';
/** The tag's dot: grey when what is shown cannot be reached, amber when anything waits for you, else green. */
export function tagTone(v: ConnectionsView | null): Tone {
  const cur = v?.list.find((c) => c.id === v.current);
  if (cur && !cur.reachable) return 'off';
  return v?.list.some((c) => (c.waiting ?? 0) > 0) ? 'warn' : 'ok';
}

/** A web address's origin, as connections are keyed. */
export const originOf = (u: string) => { try { return new URL(u).origin; } catch { return u; } };
