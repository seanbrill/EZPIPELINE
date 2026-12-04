/**
 * A run started, or its status changed (2.1.0): for what tells people elsewhere, as phone
 * alerts do (services/phone/alerts.ts). BuildService says so as it writes the row; a
 * listener never holds it up or throws into it.
 */
import { EventEmitter } from "events";

export interface RunEvent { id: string; status: string; prior: string | null }

const emitter = new EventEmitter();
emitter.setMaxListeners(20);

export function onRunEvent(fn: (e: RunEvent) => void): () => void {
  emitter.on("run", fn);
  return () => { emitter.off("run", fn); };
}

export function emitRunEvent(e: RunEvent): void {
  if (e.status === e.prior) return;
  for (const fn of emitter.listeners("run") as Array<(e: RunEvent) => void>) {
    try { fn(e); } catch (err) { console.warn(`[runEvents] a listener threw: ${err instanceof Error ? err.message : String(err)}`); }
  }
}
