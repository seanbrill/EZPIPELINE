import fs from "fs";
import os from "os";
import { execFile } from "child_process";
import { promisify } from "util";
import { DATA_DIR, DB_PATH } from "../config/index.js";
import { DatabaseService } from "./Database.js";
import { runningVersion } from "./version.js";

const execFileAsync = promisify(execFile);
const STARTED_AT = new Date();

function fileSize(p: string): number {
  try { return fs.statSync(p).size; } catch { return 0; }
}

async function docker(): Promise<{ inContainer: boolean; cli: string | null }> {
  const inContainer = fs.existsSync("/.dockerenv");
  try {
    const { stdout } = await execFileAsync("docker", ["version", "--format", "{{.Client.Version}}"], { timeout: 3000 });
    return { inContainer, cli: stdout.trim() || null };
  } catch {
    return { inContainer, cli: null };
  }
}

export async function systemHealth() {
  const db = DatabaseService.getInstance().getDb();
  const jobs = db.prepare(`SELECT id, target, status, active_step AS activeStep, started_at AS startedAt FROM builds WHERE status IN ('running','paused') ORDER BY started_at`).all();
  let disk: { total: number; free: number } | null = null;
  try {
    const s = await fs.promises.statfs(DATA_DIR);
    disk = { total: s.blocks * s.bsize, free: s.bavail * s.bsize };
  } catch { /* not supported here */ }
  return {
    version: runningVersion(),
    node: process.version,
    startedAt: STARTED_AT.toISOString(),
    uptimeSeconds: Math.round(process.uptime()),
    host: {
      hostname: os.hostname(),
      platform: process.platform,
      arch: process.arch,
      cpus: os.cpus().length,
      load: os.loadavg(),
      memory: { total: os.totalmem(), free: os.freemem(), rss: process.memoryUsage().rss },
    },
    docker: await docker(),
    // Docker (restart policy) or the desktop shell brings the server back.
    canRestart: fs.existsSync("/.dockerenv") || process.env.EZP_SUPERVISED === "1",
    database: { bytes: fileSize(DB_PATH) + fileSize(DB_PATH + "-wal") },
    disk,
    jobs,
  };
}
