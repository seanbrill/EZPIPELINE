/**
 * Runners (2.4.0, design f201): the computers that run pipelines for this server, what the
 * server itself is (a container, or not), and which of them is this computer, in the app.
 * Loaded once per session and shared by every "where it runs" tag.
 */
import { useEffect, useSyncExternalStore } from 'react';
import { api } from '../lib/api';
import { desktop, desktopMac, type RunnerHere } from '../lib/desktop';
import { useAuth } from '../contexts/AuthContext';
import { useLive } from '../contexts/LiveContext';

export interface RunnerView {
  id: string; name: string; os: string | null; arch: string | null; appVersion: string | null;
  enabled: boolean;
  /** ready: it asks for work; off: its owner turned it off; away: it has not asked lately. */
  state: 'ready' | 'off' | 'away';
  busy: number;
  owner: { id: number; username: string | null };
  createdAt: string; lastSeenAt: string | null; lastRanAt: string | null;
  /** The ids of the pipelines that run there. */
  pipelines: string[];
}
export interface RunnersData { runners: RunnerView[]; server: { place: 'container' | 'server' } }

let data: RunnersData | null = null;
let here: RunnerHere | null = null;
let loadedFor: string | null = null;
let loading: Promise<void> | null = null;
let watching = false;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((f) => f());
const subscribe = (f: () => void) => { listeners.add(f); return () => { listeners.delete(f); }; };

export async function reloadRunners() {
  loading = api<RunnersData>('/runners').then((d) => { data = d; emit(); }).catch(() => { /* tags say Server */ }).finally(() => { loading = null; });
  return loading;
}

/** This computer, for the server the window shows: only in the app. */
export async function reloadHere() {
  if (!desktop?.runner) return;
  here = await desktop.runner.state().catch(() => null);
  emit();
}

export function useRunners(load = true): RunnersData | null {
  const { user, isAuthenticated } = useAuth();
  const d = useSyncExternalStore(subscribe, () => data);
  useEffect(() => {
    if (!load || !isAuthenticated || !user || loadedFor === user || loading) return;
    loadedFor = user;
    void reloadRunners();
  }, [load, isAuthenticated, user]);
  return d;
}

export function useRunnerHere(): RunnerHere | null {
  const h = useSyncExternalStore(subscribe, () => here);
  useEffect(() => {
    if (!desktop?.runner || watching) return;
    watching = true;
    void reloadHere();
    desktop.runner.onChange(() => { void reloadHere(); });
  }, []);
  return h;
}

/** What this computer is called in a tag: on a Mac, This Mac. */
export const THIS_COMPUTER = desktopMac ? 'This Mac' : 'This computer';

/**
 * Where things run, for the tags (f201 ①): shown once any pipeline runs somewhere other than
 * the server; until then every run is on the server and nothing is said.
 */
export function useWhere() {
  const { pipelines } = useLive();
  const show = pipelines.some((p) => p.runsOn);
  const d = useRunners(show);
  const h = useRunnerHere();
  const hereId = h?.id ?? null;
  return {
    show,
    serverLabel: d?.server.place === 'container' ? 'Container' : 'Server',
    hereId,
    /** A computer's name in a tag: This Mac for this one. */
    nameOf: (r: { id: string; name: string | null }) => (hereId && r.id === hereId ? THIS_COMPUTER : r.name ?? 'A removed computer'),
  };
}
