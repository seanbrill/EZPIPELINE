/**
 * Phones (2.1.0, design f186): the keys this instance keeps for them, the phones paired, and
 * the one-time codes a QR carries.
 *
 * The keys are files in DATA_DIR/phone/, readable only by this user, so they go wherever the
 * data folder goes (a move between natively and a container) and never into an export:
 *   ca.json      the CA phones trust once (x509.ts)
 *   server.json  the certificate for this computer's names, made again when they change
 *   vapid.json   the Web Push key pair (webpush.ts)
 */
import crypto from "crypto";
import fs from "fs";
import path from "path";
import { DATA_DIR } from "../../config/index.js";
import { DatabaseService } from "../Database.js";
import { issue, makeAuthority, type Authority, type Issued } from "./x509.js";
import { makeVapidKeys, type PushSubscriptionJSON, type VapidKeys } from "./webpush.js";

const DAY = 24 * 60 * 60 * 1000;
const dir = () => path.join(DATA_DIR, "phone");

function read<T>(file: string): T | null {
  try { return JSON.parse(fs.readFileSync(path.join(dir(), file), "utf8")) as T; } catch { return null; }
}
function write(file: string, v: unknown): void {
  fs.mkdirSync(dir(), { recursive: true, mode: 0o700 });
  const p = path.join(dir(), file);
  fs.writeFileSync(`${p}.tmp`, JSON.stringify(v, null, 2), { mode: 0o600 });
  fs.renameSync(`${p}.tmp`, p);
}

/** This instance's CA, made the first time it is needed. */
export function authority(): Authority {
  const have = read<Authority>("ca.json");
  if (have?.key && have.cert) return have;
  const ca = makeAuthority(`EZPipeline CA ${crypto.randomBytes(2).toString("hex")}`);
  write("ca.json", ca);
  return ca;
}

/** Whether the CA was made yet (Settings says "no certificate yet" rather than making one to look at). */
export const hasAuthority = () => !!read<Authority>("ca.json");

/** The certificate for these names: the one kept, unless the names changed, its CA did, or it ends within 30 days. */
export function serverCertificate(names: string[]): Issued & { ca: string } {
  const ca = authority();
  const want = [...new Set(names.map((n) => n.trim().toLowerCase()).filter(Boolean))];
  let cur = read<Issued>("server.json");
  const same = !!cur && cur.names.length === want.length && want.every((n) => cur!.names.includes(n));
  let fromCa = false;
  try { fromCa = !!cur && new crypto.X509Certificate(cur.cert).checkIssued(new crypto.X509Certificate(ca.cert)); } catch { /* unreadable: make another */ }
  if (!cur || !same || !fromCa || Date.parse(cur.notAfter) - Date.now() < 30 * DAY) {
    cur = issue(ca, want);
    write("server.json", cur);
  }
  return { ...cur, ca: ca.cert };
}

/** This instance's Web Push keys, made the first time. */
export function vapidKeys(): VapidKeys {
  const have = read<VapidKeys>("vapid.json");
  if (have?.publicKey && have.privateKey) return have;
  const k = makeVapidKeys();
  write("vapid.json", k);
  return k;
}

/* ── Phones ─────────────────────────────────────────────────────────────── */

export interface Alerts { waiting: boolean; failed: boolean; started: boolean; succeeded: boolean; update: boolean }
export const DEFAULT_ALERTS: Alerts = { waiting: true, failed: true, started: false, succeeded: false, update: true };
export type Platform = "ios" | "android" | "other";

interface Row { id: string; user_id: number; name: string; platform: string; os: string | null; app: number; created_at: string; last_seen: string | null; subscription: string | null; alerts: string }
export interface Phone {
  id: string; userId: number; name: string; platform: Platform; os: string | null;
  /** Opened from the Home Screen, as an app. */
  app: boolean;
  createdAt: string; lastSeen: string | null;
  /** It can be alerted: it allowed notifications, and its subscription is kept. */
  push: boolean;
  alerts: Alerts;
}

const db = () => DatabaseService.getInstance().getDb();
const platformOf = (p: string): Platform => (p === "ios" || p === "android" ? p : "other");
function alertsOf(s: string): Alerts {
  let v: Partial<Alerts> = {};
  try { v = JSON.parse(s) ?? {}; } catch { /* the defaults */ }
  return { ...DEFAULT_ALERTS, ...Object.fromEntries(Object.entries(v).filter(([k, x]) => k in DEFAULT_ALERTS && typeof x === "boolean")) };
}
function view(r: Row): Phone {
  return { id: r.id, userId: r.user_id, name: r.name, platform: platformOf(r.platform), os: r.os, app: r.app === 1, createdAt: r.created_at, lastSeen: r.last_seen, push: !!r.subscription, alerts: alertsOf(r.alerts) };
}

export function listPhones(userId: number): Phone[] {
  return (db().prepare("SELECT * FROM phones WHERE user_id = ? ORDER BY created_at").all(userId) as Row[]).map(view);
}

export function getPhone(id: string): (Phone & { subscription: PushSubscriptionJSON | null }) | null {
  const r = db().prepare("SELECT * FROM phones WHERE id = ?").get(id) as Row | undefined;
  if (!r) return null;
  let subscription: PushSubscriptionJSON | null = null;
  try { subscription = r.subscription ? JSON.parse(r.subscription) : null; } catch { /* none */ }
  return { ...view(r), subscription };
}

/** A phone just signed in by a code: named for what it is, "iPhone 2" when there is an iPhone already. */
export function addPhone(userId: number, d: { name: string; platform: string; os?: string | null; app: boolean }): Phone {
  const base = d.name.trim().slice(0, 40) || "Phone";
  const taken = new Set(listPhones(userId).map((p) => p.name));
  let name = base;
  for (let i = 2; taken.has(name); i++) name = `${base} ${i}`;
  const id = crypto.randomUUID();
  const now = new Date().toISOString();
  db().prepare("INSERT INTO phones (id, user_id, name, platform, os, app, created_at, last_seen, alerts) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)")
    .run(id, userId, name, platformOf(d.platform), d.os?.slice(0, 40) ?? null, d.app ? 1 : 0, now, now, JSON.stringify(DEFAULT_ALERTS));
  return getPhone(id)!;
}

export function setSubscription(id: string, sub: PushSubscriptionJSON | null): void {
  db().prepare("UPDATE phones SET subscription = ? WHERE id = ?").run(sub ? JSON.stringify(sub) : null, id);
}

export function updatePhone(id: string, d: { name?: string; alerts?: Partial<Alerts>; app?: boolean }): Phone | null {
  const p = getPhone(id);
  if (!p) return null;
  if (d.name !== undefined && d.name.trim()) db().prepare("UPDATE phones SET name = ? WHERE id = ?").run(d.name.trim().slice(0, 40), id);
  if (d.alerts) {
    const next = { ...p.alerts };
    for (const k of Object.keys(DEFAULT_ALERTS) as (keyof Alerts)[]) if (typeof d.alerts[k] === "boolean") next[k] = d.alerts[k]!;
    db().prepare("UPDATE phones SET alerts = ? WHERE id = ?").run(JSON.stringify(next), id);
  }
  if (d.app !== undefined) db().prepare("UPDATE phones SET app = ? WHERE id = ?").run(d.app ? 1 : 0, id);
  return getPhone(id);
}

export function removePhone(id: string): boolean {
  return db().prepare("DELETE FROM phones WHERE id = ?").run(id).changes === 1;
}

/** Phones to alert about this: notifications allowed, and this alert on. */
export function phonesToAlert(kind: keyof Alerts): Array<Phone & { subscription: PushSubscriptionJSON }> {
  const rows = db().prepare("SELECT * FROM phones WHERE subscription IS NOT NULL").all() as Row[];
  return rows.map((r) => ({ ...view(r), subscription: JSON.parse(r.subscription!) as PushSubscriptionJSON })).filter((p) => p.alerts[kind]);
}

/** Seen now: at most once a minute, so a phone's every request does not write. */
const touched = new Map<string, number>();
export function touchPhone(id: string): void {
  const now = Date.now();
  if (now - (touched.get(id) ?? 0) < 60_000) return;
  touched.set(id, now);
  try { db().prepare("UPDATE phones SET last_seen = ? WHERE id = ?").run(new Date(now).toISOString(), id); } catch { /* not important */ }
}

/** Whether a session's phone is still paired (removing one signs it out). Cached for a few seconds. */
const alive = new Map<string, { ok: boolean; at: number }>();
export function phonePaired(id: string, userId: number): boolean {
  const c = alive.get(id);
  if (c && Date.now() - c.at < 5_000) return c.ok;
  const r = db().prepare("SELECT user_id FROM phones WHERE id = ?").get(id) as { user_id: number } | undefined;
  const ok = !!r && r.user_id === userId;
  alive.set(id, { ok, at: Date.now() });
  return ok;
}
export const forgetPhoneCache = (id: string) => { alive.delete(id); };

/* ── Codes ──────────────────────────────────────────────────────────────── */

/** A QR's code: random, once, for 10 minutes. Kept in memory: a restart only means scanning again. */
const codes = new Map<string, { userId: number; expires: number }>();
export const CODE_MINUTES = 10;

export function newCode(userId: number): { code: string; expiresAt: string } {
  const now = Date.now();
  for (const [c, v] of codes) if (v.expires < now || v.userId === userId) codes.delete(c);
  const code = crypto.randomBytes(18).toString("base64url");
  const expires = now + CODE_MINUTES * 60_000;
  codes.set(code, { userId, expires });
  return { code, expiresAt: new Date(expires).toISOString() };
}

/** Whether a code would still sign a phone in (the page shows the steps first, then uses it). */
export function peekCode(code: string): { userId: number; expiresAt: string } | null {
  const v = codes.get(code);
  if (!v || v.expires < Date.now()) return null;
  return { userId: v.userId, expiresAt: new Date(v.expires).toISOString() };
}

/** Use a code: whose it was, once. */
export function takeCode(code: string): number | null {
  const v = codes.get(code);
  codes.delete(code);
  return v && v.expires >= Date.now() ? v.userId : null;
}
