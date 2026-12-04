/**
 * Paired phones (2.1.0, design f186): each phone signed in by a scanned code, what it is,
 * where its alerts go (a Web Push subscription), and what it is alerted about. Removing one
 * signs it out: its sessions carry its id (pid), checked on every request.
 */
import { DatabaseService } from "../services/Database.js";

export function migratePhones(): void {
  const db = DatabaseService.getInstance().getDb();
  db.exec(`
    CREATE TABLE IF NOT EXISTS phones (
      id TEXT PRIMARY KEY,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      platform TEXT NOT NULL DEFAULT 'other',
      os TEXT,
      app INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      last_seen TEXT,
      subscription TEXT,
      alerts TEXT NOT NULL DEFAULT '{}'
    );
    CREATE INDEX IF NOT EXISTS idx_phones_user ON phones(user_id);
  `);
  // A table made by a test build before os was added.
  const cols = (db.prepare(`PRAGMA table_info(phones)`).all() as Array<{ name: string }>).map((c) => c.name);
  if (!cols.includes("os")) db.exec(`ALTER TABLE phones ADD COLUMN os TEXT`);
}
