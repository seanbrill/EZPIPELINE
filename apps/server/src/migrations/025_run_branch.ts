/**
 * The branch a caller asked a run to build (run_pipeline's `branch`). Null for every run that
 * built the pipeline's own branch, which is every run before this one: nothing is backfilled.
 */
import { DatabaseService } from "../services/Database.js";

export function migrateRunBranch(): void {
  const db = DatabaseService.getInstance().getDb();
  const cols = (db.prepare(`PRAGMA table_info(builds)`).all() as Array<{ name: string }>).map((c) => c.name);
  if (!cols.includes("branch")) db.exec(`ALTER TABLE builds ADD COLUMN branch TEXT`);
}
