/**
 * A computer that runs pipelines for this server, asking for work (2.4.0, design f201;
 * services/runners.ts). With its own secret (Authorization: Bearer ezr_…), never a person's token:
 *
 *   POST /runner/poll               { enabled, os, arch, appVersion, envNames, running, wait? } → { ops }
 *   POST /runner/ops/:id/output     { lines: [["o"|"e", text], …] }   410: stop it, nobody wants it
 *   POST /runner/ops/:id/done       its answer                        410: nobody is waiting
 *
 * Kept apart from routes/runners.ts (what people do with runners) so it needs nothing but the hub.
 */
import { Router, type NextFunction, type Request, type Response } from "express";
import { finish, output, poll, runnerBySecret, type RunnerRow } from "../services/runners.js";

const router = Router();

function runner(req: Request, res: Response, next: NextFunction) {
  const m = /^Bearer\s+(\S+)$/.exec(req.get("authorization") ?? "");
  const r = m ? runnerBySecret(m[1]) : null;
  if (!r) { res.status(401).json({ error: "unknown_computer", message: "This server does not know this computer: turn Run pipelines here on again." }); return; }
  (req as any).runner = r;
  next();
}

router.post("/runner/poll", runner, (req, res) => {
  const r = (req as any).runner as RunnerRow;
  let answered = false;
  const cancel = poll(r, req.body ?? {}, (ops) => {
    if (answered || res.writableEnded) return;
    answered = true;
    res.json({ ops });
  });
  // Gone before it was answered: nothing is handed to a request nobody reads.
  res.on("close", () => { if (!answered) cancel(); });
});

router.post("/runner/ops/:id/output", runner, (req, res) => {
  if (!output((req as any).runner, String(req.params.id), req.body?.lines)) { res.status(410).json({ error: "nobody_waiting", message: "Nobody is waiting for this: stop it." }); return; }
  res.json({ ok: true });
});

router.post("/runner/ops/:id/done", runner, (req, res) => {
  if (!finish((req as any).runner, String(req.params.id), req.body ?? {})) { res.status(410).json({ error: "nobody_waiting", message: "Nobody is waiting for this." }); return; }
  res.json({ ok: true });
});

export default router;
