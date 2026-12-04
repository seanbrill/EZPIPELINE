/**
 * What an API token may do, area by area (2.0.5, f177): its grant as JSON.
 * NULL for tokens made before, which keep what their level allowed
 * (services/tokenScopes.ts legacyGrant).
 */
import { DatabaseService } from "../services/Database.js";

export function migrateTokenScopes(): void {
  const db = DatabaseService.getInstance().getDb();
  const cols = db.prepare("PRAGMA table_info(api_tokens)").all() as { name: string }[];
  if (!cols.some((c) => c.name === "scopes")) db.exec("ALTER TABLE api_tokens ADD COLUMN scopes TEXT");
}
