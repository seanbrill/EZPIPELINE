/**
 * This page on a phone (2.1.0, design f186, f187): what phone it is, whether it runs as a
 * Home Screen app, its sign-in from a scanned code, and its alerts (the service worker in
 * public/sw.js, and a Web Push subscription the server sends to).
 */
import { api } from './api';
import { desktop } from './desktop';

export type Platform = 'ios' | 'android' | 'other';

export interface PhoneAlerts { waiting: boolean; failed: boolean; started: boolean; succeeded: boolean; update: boolean }
export interface PairedPhone {
  id: string; name: string; platform: Platform; os: string | null; app: boolean;
  createdAt: string; lastSeen: string | null; push: boolean; alerts: PhoneAlerts;
}
export interface PhoneSettings {
  desktop: boolean;
  lan: { wanted: boolean; on: boolean; port: number | null; names: string[]; addresses: string[]; error: string | null; fingerprint: string | null; authRequired: boolean } | null;
  address: string | null;
  phones: PairedPhone[];
  thisPhone: string | null;
  vapidKey: string;
}
export interface PairCode { code: string; expiresAt: string; minutes: number; url: string | null; via: 'wifi' | 'address' | null; secure: boolean; why?: string }

export function platform(): Platform {
  const ua = navigator.userAgent;
  if (/iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1)) return 'ios';
  if (/Android/.test(ua)) return 'android';
  return 'other';
}

export function osName(): string | null {
  const ua = navigator.userAgent;
  const ios = /OS (\d+)[_.]\d/.exec(ua);
  if (platform() === 'ios' && ios) return `iOS ${ios[1]}`;
  const android = /Android (\d+)/.exec(ua);
  return android ? `Android ${android[1]}` : null;
}

export function deviceName(): string {
  const p = platform();
  if (p === 'ios') return /iPad/.test(navigator.userAgent) || (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1) ? 'iPad' : 'iPhone';
  if (p === 'android') return 'Android phone';
  return 'Phone';
}

/** Opened from the Home Screen, as an app. */
export function standalone(): boolean {
  return window.matchMedia?.('(display-mode: standalone)').matches || (navigator as Navigator & { standalone?: boolean }).standalone === true;
}

/** This browser's phone, once it signed in by a code. */
const KEY = 'ezp.phone';
export const thisPhoneId = (): string | null => { try { return (JSON.parse(localStorage.getItem(KEY) ?? 'null') as { id?: string } | null)?.id ?? null; } catch { return null; } };
export const rememberPhone = (id: string) => localStorage.setItem(KEY, JSON.stringify({ id }));
export const forgetPhone = () => localStorage.removeItem(KEY);

/** Why this phone cannot get alerts, in words; null when it can. */
export function pushBlocked(): string | null {
  if (!window.isSecureContext) return 'Alerts need HTTPS, and this page is not on it.';
  if (!('serviceWorker' in navigator) || !('PushManager' in window) || !('Notification' in window)) {
    if (platform() === 'ios' && !standalone()) return 'On an iPhone, only an app on the Home Screen gets alerts.';
    if (platform() === 'ios') return 'This iPhone is too old for alerts from a web app (they need iOS 16.4).';
    return 'This browser does not do alerts from a web page.';
  }
  return null;
}

export async function registerWorker(): Promise<ServiceWorkerRegistration | null> {
  if (desktop || !('serviceWorker' in navigator) || !window.isSecureContext) return null;
  try { return await navigator.serviceWorker.register('/sw.js', { scope: '/' }); } catch { return null; }
}

const keyBytes = (b64u: string) => {
  const s = atob(b64u.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (b64u.length % 4)) % 4));
  return Uint8Array.from(s, (c) => c.charCodeAt(0));
};

/** Subscribe this phone with the server's key and tell the server where its alerts go. */
async function subscribe(phoneId: string, vapidKey: string): Promise<void> {
  const reg = (await registerWorker()) ?? (await navigator.serviceWorker.ready);
  await navigator.serviceWorker.ready;
  let sub = await reg.pushManager.getSubscription();
  // A subscription made with another key (the instance's keys were made again) is useless.
  const current = sub?.options.applicationServerKey ? new Uint8Array(sub.options.applicationServerKey) : null;
  const want = keyBytes(vapidKey);
  if (sub && current && (current.length !== want.length || current.some((b, i) => b !== want[i]))) { await sub.unsubscribe(); sub = null; }
  sub ??= await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: want });
  await api(`/phone/${encodeURIComponent(phoneId)}/push`, { method: 'PUT', body: { subscription: sub.toJSON(), app: standalone() } });
}

/** Allow notifications (from a tap: a phone asks only then), then subscribe. */
export async function enableAlerts(phoneId: string, vapidKey: string): Promise<'on' | 'denied' | string> {
  const blocked = pushBlocked();
  if (blocked) return blocked;
  const p = await Notification.requestPermission();
  if (p !== 'granted') return 'denied';
  try { await subscribe(phoneId, vapidKey); return 'on'; } catch (e) { return e instanceof Error ? e.message : String(e); }
}

/** When the app opens on a phone: the service worker, alerts kept pointing at the server, and a sign-in that does not run out. */
export async function keepPhone(onToken: (token: string) => void): Promise<void> {
  const id = thisPhoneId();
  if (!id || !localStorage.getItem('token')) return;
  await registerWorker();
  try {
    const iat = JSON.parse(atob((localStorage.getItem('token') ?? '').split('.')[1].replace(/-/g, '+').replace(/_/g, '/'))).iat as number;
    if (Date.now() / 1000 - iat > 7 * 24 * 3600) onToken((await api<{ token: string }>('/phone/refresh', { method: 'POST' })).token);
  } catch { /* the next start tries again */ }
  if (!pushBlocked() && Notification.permission === 'granted') {
    try {
      const s = await api<PhoneSettings>('/phone');
      if (s.thisPhone === id) await subscribe(id, s.vapidKey);
    } catch { /* offline: next time */ }
  }
}
