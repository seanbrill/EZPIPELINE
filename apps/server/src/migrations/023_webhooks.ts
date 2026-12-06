/**
 * Webhooks (2.3.0, design f200): addresses a person's runs are posted to when one starts,
 * waits at a gate or finishes, and what was posted. A webhook a token made goes with that
 * token (token_id, ON DELETE CASCADE): revoking it stops what it set up. The secret is sealed
 * (services/webhooks.ts); a delivery keeps the body it sends, byte for byte, so a retry and
 * its signature are the same each time.
 */
import { DatabaseService } from "../services/Database.js";

export function migrateWebhooks(): void {
  DatabaseService.getInstance().getDb().exec(`
    CREATE TABLE IF NOT EXISTS webhooks (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      token_id INTEGER REFERENCES api_tokens(id) ON DELETE CASCADE,
      url TEXT NOT NULL,
      events TEXT NOT NULL,
      pipelines TEXT,
      secret TEXT NOT NULL,
      enabled INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_webhooks_user ON webhooks(user_id);
    CREATE TABLE IF NOT EXISTS webhook_deliveries (
      id TEXT PRIMARY KEY,
      webhook_id INTEGER NOT NULL REFERENCES webhooks(id) ON DELETE CASCADE,
      event TEXT NOT NULL,
      run_id TEXT,
      body TEXT NOT NULL,
      created_at TEXT NOT NULL,
      state TEXT NOT NULL DEFAULT 'pending',
      attempts INTEGER NOT NULL DEFAULT 0,
      next_at TEXT,
      last_at TEXT,
      last_status INTEGER,
      last_error TEXT,
      last_ms INTEGER
    );
    CREATE INDEX IF NOT EXISTS idx_webhook_deliveries_due ON webhook_deliveries(state, next_at);
    CREATE INDEX IF NOT EXISTS idx_webhook_deliveries_hook ON webhook_deliveries(webhook_id, created_at);
  `);
}
