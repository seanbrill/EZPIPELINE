/**
 * Environments (2.1.0, design f180): the tags a pipeline wears, and their
 * colours. `scope` is '' for everywhere, or a group's path: a row there adds
 * an environment for that group and the groups inside it, or, when the name
 * is also known further up, colours it differently for that group.
 */
import { DatabaseService } from "../services/Database.js";

export function migrateEnvironments(): void {
  DatabaseService.getInstance().getDb().exec(`
    CREATE TABLE IF NOT EXISTS environments (
      scope TEXT NOT NULL DEFAULT '',
      name TEXT NOT NULL COLLATE NOCASE,
      color TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      PRIMARY KEY (scope, name)
    )
  `);
}
