/**
 * Runners (2.4.0, design f201): computers that run pipelines for this server, natively, as the
 * person who turned them on (the desktop app's Settings › Where it runs). A pipeline runs on the
 * server, or on one of them (pipeline_runners, set by an admin); a run says where it ran.
 *
 *   runners            one per computer and server: its name, what it is, the hash of its secret,
 *                      its owner's switch (enabled), when it last asked for work
 *   pipeline_runners   the pipelines that run on a computer. No foreign key on purpose: a
 *                      computer that is removed leaves its pipelines saying so, rather than
 *                      quietly running them on the server, where a Mac's build cannot run
 *   builds             runner_id, runner_name (as it was called then), runner_wait (since when a
 *                      run has waited for its computer; null once it started there)
 */
import { DatabaseService } from "../services/Database.js";

export function migrateRunners(): void {
  const db = DatabaseService.getInstance().getDb();
  db.exec(`
    CREATE TABLE IF NOT EXISTS runners (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      secret_hash TEXT NOT NULL UNIQUE,
      os TEXT,
      arch TEXT,
      app_version TEXT,
      enabled INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL,
      last_seen_at TEXT
    );
    CREATE TABLE IF NOT EXISTS pipeline_runners (
      pipeline_id TEXT PRIMARY KEY,
      runner_id TEXT NOT NULL,
      set_by INTEGER,
      set_at TEXT NOT NULL
    );
  `);
  const cols = (db.prepare(`PRAGMA table_info(builds)`).all() as Array<{ name: string }>).map((c) => c.name);
  if (!cols.includes("runner_id")) db.exec(`ALTER TABLE builds ADD COLUMN runner_id TEXT`);
  if (!cols.includes("runner_name")) db.exec(`ALTER TABLE builds ADD COLUMN runner_name TEXT`);
  if (!cols.includes("runner_wait")) db.exec(`ALTER TABLE builds ADD COLUMN runner_wait TEXT`);
}
