/**
 * Sign-in and verifying it is you (2.2.0, design f191): an authenticator app per person (its
 * secret encrypted, the last code step used, recovery codes as hashes) and passkeys (the public
 * key alone: a passkey's private key never leaves the person's device).
 */
import { DatabaseService } from "../services/Database.js";

export function migrateSignIn(): void {
  const db = DatabaseService.getInstance().getDb();
  db.exec(`
    CREATE TABLE IF NOT EXISTS user_totp (
      user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
      secret TEXT NOT NULL,
      last_step INTEGER NOT NULL DEFAULT -1,
      recovery TEXT NOT NULL DEFAULT '[]',
      created_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS passkeys (
      id TEXT PRIMARY KEY,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      rp_id TEXT NOT NULL,
      public_key TEXT NOT NULL,
      alg INTEGER NOT NULL,
      sign_count INTEGER NOT NULL DEFAULT 0,
      backed_up INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      last_used_at TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_passkeys_user ON passkeys(user_id);
  `);
}
