/**
 * Who it is, checked (2.2.0, designs f190 E3 and f191 A1/A2): authenticator apps, passkeys,
 * Touch ID in the desktop app, emailed codes, and the short proofs a run asks for.
 *
 *   Authenticator app   TOTP (services/totp.ts). Its secret is kept encrypted; 8 recovery codes,
 *                       each usable once, are kept as hashes.
 *   Passkeys            WebAuthn (services/webauthn.ts). The public key alone is kept.
 *   Touch ID            In the desktop app the window cannot use a passkey (Electron has no Touch ID
 *                       for WebAuthn), so the app asks macOS itself and vouches for the answer with
 *                       its token (POST /desktop/vouch). A person turns it on for their account.
 *   Email code          For a gate, when someone has no app yet: 6 digits, 10 minutes, 5 tries.
 *
 * Challenges and used proofs are kept in memory: a restart makes a person ask again, nothing more.
 */
import crypto from "crypto";
import jwt from "jsonwebtoken";
import { hkdfSync } from "crypto";
import { DatabaseService } from "./Database.js";
import { SettingsService } from "./SettingsService.js";
import { JWT_SECRET } from "../config/secret.js";
import { newSecret, verifyTotp } from "./totp.js";
import type { Alg } from "./webauthn.js";

const db = () => DatabaseService.getInstance().getDb();

// ── Secrets at rest ──────────────────────────────────────────────────────────

const key = () => Buffer.from(hkdfSync("sha256", JWT_SECRET, "ezpipeline-sign-in", "totp-v1", 32));

function seal(plain: string): string {
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv("aes-256-gcm", key(), iv);
  const body = Buffer.concat([c.update(plain, "utf8"), c.final()]);
  return `totp:v1:${iv.toString("base64")}:${c.getAuthTag().toString("base64")}:${body.toString("base64")}`;
}

function open(stored: string): string | null {
  const [a, b, iv, tag, body] = stored.split(":");
  if (a !== "totp" || b !== "v1" || !iv || !tag || !body) return null;
  try {
    const d = crypto.createDecipheriv("aes-256-gcm", key(), Buffer.from(iv, "base64"));
    d.setAuthTag(Buffer.from(tag, "base64"));
    return Buffer.concat([d.update(Buffer.from(body, "base64")), d.final()]).toString("utf8");
  } catch { return null; }
}

const hash = (s: string) => crypto.createHash("sha256").update(s).digest("hex");

// ── Tries: a few wrong codes, then a wait ────────────────────────────────────

const tries = new Map<string, { n: number; until: number }>();
/** Seconds to wait before another try, or 0. */
export function waitFor(who: string): number {
  const t = tries.get(who);
  if (!t || t.until < Date.now()) return 0;
  return t.n >= 5 ? Math.ceil((t.until - Date.now()) / 1000) : 0;
}
function missed(who: string) {
  const t = tries.get(who);
  const fresh = !t || t.until < Date.now();
  tries.set(who, { n: fresh ? 1 : t!.n + 1, until: Date.now() + 5 * 60_000 });
}
const hit = (who: string) => tries.delete(who);

// ── Authenticator app ────────────────────────────────────────────────────────

const pending = new Map<number, { secret: string; until: number }>();

/** Adding an app: a new secret, kept aside until a code from the app proves it was saved. */
export function startTotp(userId: number): string {
  const secret = newSecret();
  pending.set(userId, { secret, until: Date.now() + 15 * 60_000 });
  return secret;
}

/** The first code from the app: the secret is kept, and 8 recovery codes are made (shown once). */
export function confirmTotp(userId: number, code: unknown): string[] | null {
  const p = pending.get(userId);
  if (!p || p.until < Date.now()) return null;
  const step = verifyTotp(p.secret, code);
  if (step === null) return null;
  pending.delete(userId);
  const codes = recoveryCodes();
  db().prepare(`INSERT INTO user_totp (user_id, secret, last_step, recovery, created_at) VALUES (?, ?, ?, ?, ?)
                ON CONFLICT(user_id) DO UPDATE SET secret = excluded.secret, last_step = excluded.last_step, recovery = excluded.recovery, created_at = excluded.created_at`)
    .run(userId, seal(p.secret), step, JSON.stringify(codes.map((c) => ({ h: hash(c), used: null }))), new Date().toISOString());
  return codes;
}

const recoveryCodes = () => Array.from({ length: 8 }, () => {
  const raw = crypto.randomBytes(5).toString("hex");   // 10 hex characters
  return `${raw.slice(0, 5)}-${raw.slice(5)}`;
});

/** New recovery codes, the old ones gone (shown once). Null without an app. */
export function renewRecoveryCodes(userId: number): string[] | null {
  if (!hasTotp(userId)) return null;
  const codes = recoveryCodes();
  db().prepare("UPDATE user_totp SET recovery = ? WHERE user_id = ?").run(JSON.stringify(codes.map((c) => ({ h: hash(c), used: null }))), userId);
  return codes;
}

export function removeTotp(userId: number) {
  db().prepare("DELETE FROM user_totp WHERE user_id = ?").run(userId);
}

export function totpInfo(userId: number): { on: boolean; since: string | null; recoveryLeft: number } {
  const r = db().prepare("SELECT created_at, recovery FROM user_totp WHERE user_id = ?").get(userId) as { created_at: string; recovery: string } | undefined;
  if (!r) return { on: false, since: null, recoveryLeft: 0 };
  let list: { used: string | null }[] = [];
  try { list = JSON.parse(r.recovery); } catch { /* none */ }
  return { on: true, since: r.created_at, recoveryLeft: list.filter((x) => !x.used).length };
}

export const hasTotp = (userId: number) => !!db().prepare("SELECT 1 FROM user_totp WHERE user_id = ?").get(userId);

/** A code from the person's app, or one of their recovery codes (used up). */
export function checkTotp(userId: number, code: unknown): "totp" | "recovery" | "wait" | null {
  const who = `totp:${userId}`;
  if (waitFor(who)) return "wait";
  const r = db().prepare("SELECT secret, last_step, recovery FROM user_totp WHERE user_id = ?").get(userId) as { secret: string; last_step: number; recovery: string } | undefined;
  if (!r) return null;
  const typed = String(code ?? "").trim().toLowerCase();
  if (/^[0-9a-f]{5}-?[0-9a-f]{5}$/.test(typed)) {
    const h = hash(typed.includes("-") ? typed : `${typed.slice(0, 5)}-${typed.slice(5)}`);
    let list: { h: string; used: string | null }[] = [];
    try { list = JSON.parse(r.recovery); } catch { /* none */ }
    const found = list.find((x) => x.h === h && !x.used);
    if (!found) { missed(who); return null; }
    found.used = new Date().toISOString();
    db().prepare("UPDATE user_totp SET recovery = ? WHERE user_id = ?").run(JSON.stringify(list), userId);
    hit(who);
    return "recovery";
  }
  const secret = open(r.secret);
  if (!secret) return null;
  const step = verifyTotp(secret, typed, Date.now(), r.last_step);
  if (step === null) { missed(who); return null; }
  // Only if no one used this step meanwhile: a code works once.
  const ok = db().prepare("UPDATE user_totp SET last_step = ? WHERE user_id = ? AND last_step < ?").run(step, userId, step).changes === 1;
  if (!ok) { missed(who); return null; }
  hit(who);
  return "totp";
}

// ── Emailed codes, for a gate or a run ───────────────────────────────────────

const mailed = new Map<number, { h: string; until: number; n: number }>();

export function newMailedCode(userId: number): string {
  const code = String(crypto.randomInt(100000, 1000000));
  mailed.set(userId, { h: hash(code), until: Date.now() + 10 * 60_000, n: 0 });
  return code;
}

export function checkMailedCode(userId: number, code: unknown): boolean {
  const m = mailed.get(userId);
  if (!m || m.until < Date.now() || m.n >= 5) return false;
  m.n++;
  const ok = hash(String(code ?? "").trim()) === m.h;
  if (ok) mailed.delete(userId);
  return ok;
}

// ── Passkeys ─────────────────────────────────────────────────────────────────

export interface PasskeyRow { id: string; user_id: number; name: string; rp_id: string; public_key: string; alg: number; sign_count: number; backed_up: number; created_at: string; last_used_at: string | null }

export const passkeysOf = (userId: number) =>
  db().prepare("SELECT * FROM passkeys WHERE user_id = ? ORDER BY created_at").all(userId) as PasskeyRow[];

export const passkeyById = (id: string) => db().prepare("SELECT * FROM passkeys WHERE id = ?").get(id) as PasskeyRow | undefined;

export function addPasskey(userId: number, p: { id: string; name: string; rpId: string; jwk: crypto.JsonWebKey; alg: Alg; signCount: number; backedUp: boolean }) {
  db().prepare("INSERT INTO passkeys (id, user_id, name, rp_id, public_key, alg, sign_count, backed_up, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)")
    .run(p.id, userId, p.name.slice(0, 60), p.rpId, JSON.stringify(p.jwk), p.alg, p.signCount, p.backedUp ? 1 : 0, new Date().toISOString());
}

export function usedPasskey(id: string, signCount: number) {
  db().prepare("UPDATE passkeys SET sign_count = ?, last_used_at = ? WHERE id = ?").run(signCount, new Date().toISOString(), id);
}

export function removePasskey(userId: number, id: string): boolean {
  return db().prepare("DELETE FROM passkeys WHERE id = ? AND user_id = ?").run(id, userId).changes === 1;
}

export function renamePasskey(userId: number, id: string, name: string): boolean {
  return db().prepare("UPDATE passkeys SET name = ? WHERE id = ? AND user_id = ?").run(name.trim().slice(0, 60), id, userId).changes === 1;
}

/** A person's WebAuthn user handle: the same for all their passkeys, and saying nothing about them. */
export const userHandle = (userId: number) => crypto.createHmac("sha256", JWT_SECRET).update(`webauthn-user:${userId}`).digest().subarray(0, 16).toString("base64url");

// ── Touch ID in the desktop app ──────────────────────────────────────────────

const touchKey = (userId: number) => `touchid.${userId}`;
export const touchIdOn = (userId: number) => SettingsService.getInstance().get(touchKey(userId)) === "1";
export const setTouchId = (userId: number, on: boolean) => SettingsService.getInstance().set(touchKey(userId), on ? "1" : "0");
/** Who turned Touch ID on, for the desktop app's sign-in page. */
export function touchIdPeople(): { id: number; username: string; displayName: string | null }[] {
  const rows = db().prepare("SELECT id, username, display_name FROM users ORDER BY id").all() as { id: number; username: string; display_name: string | null }[];
  return rows.filter((r) => touchIdOn(r.id)).map((r) => ({ id: r.id, username: r.username, displayName: r.display_name }));
}

// ── Challenges ───────────────────────────────────────────────────────────────

export type Purpose = "register" | "sign-in" | "verify";
interface Challenge { challenge: string; purpose: Purpose; userId: number | null; origin: string | null; rpId: string | null; until: number; vouched: boolean }
const challenges = new Map<string, Challenge>();

function prune() {
  const now = Date.now();
  for (const [k, c] of challenges) if (c.until < now) challenges.delete(k);
  while (challenges.size > 500) challenges.delete(challenges.keys().next().value as string);
}

/** A challenge for a passkey (or Touch ID): its id, and the random bytes the device signs. */
export function newChallenge(purpose: Purpose, userId: number | null, rp: { origin: string; rpId: string } | null): { id: string; challenge: string } {
  prune();
  const id = crypto.randomBytes(16).toString("base64url");
  const challenge = crypto.randomBytes(32).toString("base64url");
  challenges.set(id, { challenge, purpose, userId, origin: rp?.origin ?? null, rpId: rp?.rpId ?? null, until: Date.now() + 3 * 60_000, vouched: false });
  return { id, challenge };
}

/** Take a challenge: once only, for its purpose and person. */
export function takeChallenge(id: unknown, purpose: Purpose, userId: number | null): Challenge | null {
  if (typeof id !== "string") return null;
  const c = challenges.get(id);
  if (!c || c.until < Date.now() || c.purpose !== purpose) return null;
  if (c.userId !== null && userId !== null && c.userId !== userId) return null;
  challenges.delete(id);
  return c;
}

/** The desktop app says Touch ID passed for this challenge. */
export function vouch(id: unknown): boolean {
  if (typeof id !== "string") return false;
  const c = challenges.get(id);
  if (!c || c.until < Date.now()) return false;
  c.vouched = true;
  return true;
}

// ── Proofs: a check, carried to the request it is for ────────────────────────

export type Method = "mfa" | "passkey" | "phrase";
const usedProofs = new Map<string, number>();

/** A proof that this person just did this check, for this pipeline: 2 minutes, one run. */
export function issueProof(userId: number, pipelineId: string, method: Method): string {
  return jwt.sign({ scope: "step-up", uid: userId, pl: pipelineId, m: method, n: crypto.randomBytes(9).toString("base64url") }, JWT_SECRET, { expiresIn: 120 });
}

/** Which of `needed` the proofs do not cover. Covered ones are used up, so they never count twice. */
export function useProofs(userId: number, pipelineId: string, proofs: unknown, needed: Method[]): Method[] {
  const now = Date.now();
  for (const [n, until] of usedProofs) if (until < now) usedProofs.delete(n);
  const list = Array.isArray(proofs) ? proofs.filter((p): p is string => typeof p === "string").slice(0, 8) : [];
  const found = new Map<Method, { n: string; exp: number }>();
  for (const p of list) {
    try {
      const d = jwt.verify(p, JWT_SECRET) as { scope?: string; uid?: number; pl?: string; m?: Method; n?: string; exp?: number };
      if (d.scope !== "step-up" || d.uid !== userId || d.pl !== pipelineId || !d.m || !d.n || usedProofs.has(d.n)) continue;
      found.set(d.m, { n: d.n, exp: (d.exp ?? 0) * 1000 });
    } catch { /* not a proof, or run out */ }
  }
  const missing = needed.filter((m) => !found.has(m));
  // Used up only when the run goes ahead: one missing, and the person keeps the ones they did.
  if (!missing.length) for (const m of needed) { const f = found.get(m)!; usedProofs.set(f.n, f.exp); }
  return missing;
}
