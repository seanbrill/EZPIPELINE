/**
 * A profile picture per person (Phase 14, f174): a small square image, kept in
 * the database as a data URL so it travels with backups and bundles, and is
 * served only to people signed in.
 */
import { DatabaseService } from "../services/Database.js";

export function migrateUserAvatar(): void {
  const db = DatabaseService.getInstance().getDb();
  const cols = (db.prepare(`PRAGMA table_info(users)`).all() as Array<{ name: string }>).map((c) => c.name);
  if (!cols.includes("avatar")) db.exec(`ALTER TABLE users ADD COLUMN avatar TEXT`);
}
