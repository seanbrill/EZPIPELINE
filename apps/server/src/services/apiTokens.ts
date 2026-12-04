/**
 * Personal API tokens. `ezp_` and 43 characters of randomness; only the
 * SHA-256 is kept, so a database copy holds nothing that signs in. A token
 * acts as its owner and never more, limited further by its grant: what it may
 * do, area by area (services/tokenScopes.ts, design sheet f177).
 *
 * Tokens made before 2.0.5 have a level (read, run, full) and no grant; they
 * keep what that level allowed (legacyGrant). The level column stays, CHECKed
 * to those three: a new token stores the preset it matches, or "read" when it
 * is custom, so anything that still reads the level alone errs on less.
 */
import crypto from "crypto";
import { DatabaseService } from "./Database.js";
import { legacyGrant, NO_GRANT, presetOf, type Grant } from "./tokenScopes.js";

export type TokenLevel = "read" | "run" | "full";
export const LEVELS: TokenLevel[] = ["read", "run", "full"];
export const PREFIX = "ezp_";

export interface ApiTokenRow { id: number; user_id: number; name: string; last4: string; level: TokenLevel; scopes: string | null; created_at: string; last_used_at: string | null; expires_at: string | null }

const COLS = "id, user_id, name, last4, level, scopes, created_at, last_used_at, expires_at";
const hash = (t: string) => crypto.createHash("sha256").update(t).digest("hex");
const db = () => DatabaseService.getInstance().getDb();
const bad = (m: string) => Object.assign(new Error(m), { status: 400 });

/** What a token may do: its grant, or its old level's. */
export function grantOf(row: Pick<ApiTokenRow, "level" | "scopes">): Grant {
  if (row.scopes) {
    try { return { ...NO_GRANT, ...(JSON.parse(row.scopes) as Grant) }; } catch { /* unreadable: the level's */ }
  }
  return legacyGrant(row.level);
}

const levelFor = (g: Grant): TokenLevel => {
  const p = presetOf(g, true);
  return p ?? "read";
};

/** A grant for the request: `grant` as given, or a 2.0.4 caller's `level` as that preset. */
export function grantFromRequest(body: { grant?: unknown; level?: unknown }): Grant | { level: TokenLevel } {
  if (body.grant !== undefined) return body.grant as Grant;
  const level = String(body.level ?? "");
  if (!LEVELS.includes(level as TokenLevel)) throw bad("Say what it may do: grant (area by area) or level (read, run or full).");
  return { level: level as TokenLevel };
}

export function createToken(userId: number, name: string, what: Grant | { level: TokenLevel }, days: number | null): { token: string; row: ApiTokenRow } {
  const n = name.trim().slice(0, 60);
  if (!n) throw bad("Give it a name you will recognise.");
  if (days !== null && (!Number.isInteger(days) || days < 1 || days > 3650)) throw bad("Expiry is 1 to 3650 days, or never.");
  const count = (db().prepare("SELECT COUNT(*) n FROM api_tokens WHERE user_id = ?").get(userId) as { n: number }).n;
  if (count >= 50) throw bad("You have 50 tokens. Revoke some first.");
  // A 2.0.4 caller asking for a level gets what that level meant, stored as a grant.
  const grant: Grant = "level" in what ? legacyGrant(what.level) : what;
  const token = PREFIX + crypto.randomBytes(32).toString("base64url");
  const expires = days === null ? null : new Date(Date.now() + days * 86400_000).toISOString();
  const info = db().prepare("INSERT INTO api_tokens (user_id, name, token_hash, last4, level, scopes, expires_at) VALUES (?, ?, ?, ?, ?, ?, ?)")
    .run(userId, n, hash(token), token.slice(-4), levelFor(grant), JSON.stringify(grant), expires);
  return { token, row: db().prepare(`SELECT ${COLS} FROM api_tokens WHERE id = ?`).get(info.lastInsertRowid) as ApiTokenRow };
}

/** Change what one of your tokens may do. The token itself stays the same. */
export function updateTokenGrant(userId: number, id: number, grant: Grant): ApiTokenRow | null {
  const changed = db().prepare("UPDATE api_tokens SET scopes = ?, level = ? WHERE id = ? AND user_id = ?").run(JSON.stringify(grant), levelFor(grant), id, userId).changes;
  return changed ? (db().prepare(`SELECT ${COLS} FROM api_tokens WHERE id = ?`).get(id) as ApiTokenRow) : null;
}

export function listTokens(userId: number): ApiTokenRow[] {
  return db().prepare(`SELECT ${COLS} FROM api_tokens WHERE user_id = ? ORDER BY created_at DESC`).all(userId) as ApiTokenRow[];
}

export function revokeToken(userId: number, id: number): boolean {
  return db().prepare("DELETE FROM api_tokens WHERE id = ? AND user_id = ?").run(id, userId).changes > 0;
}

/** The token's row if it is real and not expired. Marks it used. */
export function lookupToken(raw: string): ApiTokenRow | null {
  if (!raw.startsWith(PREFIX) || raw.length > 100) return null;
  const row = db().prepare(`SELECT ${COLS} FROM api_tokens WHERE token_hash = ?`).get(hash(raw)) as ApiTokenRow | undefined;
  if (!row) return null;
  if (row.expires_at && new Date(row.expires_at).getTime() < Date.now()) return null;
  // At most once a minute, so a busy script does not write on every call.
  if (!row.last_used_at || Date.now() - new Date(row.last_used_at + (row.last_used_at.includes("T") ? "" : "Z")).getTime() > 60_000) {
    db().prepare("UPDATE api_tokens SET last_used_at = ? WHERE id = ?").run(new Date().toISOString(), row.id);
  }
  return row;
}
