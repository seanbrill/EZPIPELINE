/**
 * Everyone's profile picture (Phase 14, f174), loaded once per session and
 * shared by every Avatar. Keyed by username and by display name, since some
 * places only know one of them.
 */
import { useEffect, useSyncExternalStore } from 'react';
import { api } from '../lib/api';
import { useAuth } from '../contexts/AuthContext';

let pics = new Map<string, string>();
let loadedFor: string | null = null;
let loading: Promise<void> | null = null;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((f) => f());
const subscribe = (f: () => void) => { listeners.add(f); return () => { listeners.delete(f); }; };
const snapshot = () => pics;

export async function reloadAvatars() {
  loading = api<{ avatars: { username: string; displayName: string; src: string }[] }>('/users/avatars')
    .then((r) => {
      const m = new Map<string, string>();
      for (const a of r.avatars) { m.set(a.username, a.src); if (!m.has(a.displayName)) m.set(a.displayName, a.src); }
      pics = m;
      emit();
    })
    .catch(() => { /* initials it is */ })
    .finally(() => { loading = null; });
  return loading;
}

export function useAvatar(name: string | undefined): string | undefined {
  const { user, isAuthenticated } = useAuth();
  const map = useSyncExternalStore(subscribe, snapshot);
  useEffect(() => {
    if (!isAuthenticated || !user || loadedFor === user || loading) return;
    loadedFor = user;
    pics = new Map();
    void reloadAvatars();
  }, [isAuthenticated, user]);
  return name ? map.get(name) : undefined;
}
