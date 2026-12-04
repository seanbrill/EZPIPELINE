/**
 * How a run was started (2.1.0, design f181): from the app, an API token, an
 * agent over MCP, or the assistant (a person pressing its Run it). The label
 * names the token or the agent. Older runs have neither: they read "a person".
 */
import { DatabaseService } from "../services/Database.js";

export function migrateTriggerVia(): void {
  const db = DatabaseService.getInstance().getDb();
  const cols = (db.prepare(`PRAGMA table_info(builds)`).all() as Array<{ name: string }>).map((c) => c.name);
  if (!cols.includes("trigger_via")) db.exec(`ALTER TABLE builds ADD COLUMN trigger_via TEXT`);
  if (!cols.includes("trigger_label")) db.exec(`ALTER TABLE builds ADD COLUMN trigger_label TEXT`);
}
