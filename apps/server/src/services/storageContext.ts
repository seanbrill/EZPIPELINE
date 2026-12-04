/** The running server's paths, database and pipelines, for services/storage.ts (kept apart so its tests need none of it). */
import { DATA_DIR, DB_PATH, LOGS_DIR } from "../config/index.js";
import { DatabaseService } from "./Database.js";
import EZPipelineController from "../controllers/EZPipelineController.js";
import type { StorageContext } from "./storage.js";

export function storageContext(): StorageContext {
  return {
    dataDir: DATA_DIR, logsDir: LOGS_DIR, dbPath: DB_PATH,
    db: DatabaseService.getInstance().getDb(),
    pipelines: EZPipelineController.instance?.targets ?? [],
  };
}
