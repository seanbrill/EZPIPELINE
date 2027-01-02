/**
 * Runners (2.4.0, design f201; services/runners.ts): computers that run pipelines for this server.
 *
 * Signed in:
 *   GET    /runners                      the computers (an admin sees all, others their own), and
 *                                        what this server is (a container, or not)
 *   POST   /runners                      this computer: { name, os, arch, appVersion } → { runner, secret }
 *                                        (the desktop app's Run pipelines here, an admin; the secret once)
 *   PATCH  /runners/:id                  { name?, enabled? }: its owner or an admin
 *   DELETE /runners/:id                  forget it: its owner or an admin
 *   PUT    /pipelines/:id/runner         { runnerId | null }: where a pipeline runs. Admins only
 *
 * The computer itself asks for work at /runner/… (routes/runner.ts).
 */
import { Router, type Request, type Response } from "express";
import fs from "fs";
import { authenticateToken } from "../middleware/auth.js";
import { PermissionsService } from "../services/PermissionsService.js";
import EZPipelineController from "../controllers/EZPipelineController.js";
import { createRunner, deleteRunner, getRunner, listRunners, setPlacement, updateRunner, viewOf, type RunnerRow } from "../services/runners.js";
import { errorCode } from "./errorCode.js";

const router = Router();
const perms = () => PermissionsService.getInstance();
const fail = (res: Response, e: any, what: string) => res.status(e?.status ?? 500).json({ error: errorCode(e?.status ?? 500), message: e?.status ? e.message : `Could not ${what}.` });

/** Where this server runs its own pipelines, as the chips say it. */
const serverPlace = () => (fs.existsSync("/.dockerenv") || fs.existsSync("/run/.containerenv") ? "container" : "server");

router.get("/runners", authenticateToken, (req, res) => {
  const me = Number((req as any).user.id);
  const admin = perms().isAdmin(me);
  const rows = listRunners().filter((r) => admin || r.user_id === me);
  res.json({ runners: rows.map(viewOf), server: { place: serverPlace() } });
});

router.post("/runners", authenticateToken, (req, res) => {
  if ((req as any).user?.viaToken) { res.status(403).json({ error: "invalid_request", message: "A computer is turned on from the EZPipeline app on it, signed in." }); return; }
  // Runners are an admin's, as where pipelines run is: Settings › Admin › Where it runs.
  if (!perms().isAdmin(Number((req as any).user.id))) { res.status(403).json({ error: "admin_only", message: "Only an admin turns a computer on to run pipelines." }); return; }
  try {
    res.status(201).json(createRunner(Number((req as any).user.id), req.body ?? {}));
  } catch (e) { fail(res, e, "turn this computer on"); }
});

/** Its owner, or an admin. */
function mine(req: Request, res: Response): RunnerRow | null {
  const r = getRunner(String(req.params.id));
  const me = Number((req as any).user.id);
  if (!r || (r.user_id !== me && !perms().isAdmin(me))) { res.status(404).json({ error: "no_such_computer", message: "No such computer." }); return null; }
  return r;
}

router.patch("/runners/:id", authenticateToken, (req, res) => {
  const r = mine(req, res);
  if (!r) return;
  try { res.json({ runner: updateRunner(r.id, req.body ?? {}) }); } catch (e) { fail(res, e, "change it"); }
});

router.delete("/runners/:id", authenticateToken, (req, res) => {
  const r = mine(req, res);
  if (!r) return;
  deleteRunner(r.id);
  res.json({ ok: true });
});

router.put("/pipelines/:id/runner", authenticateToken, (req, res) => {
  const me = Number((req as any).user.id);
  if (!perms().isAdmin(me)) { res.status(403).json({ error: "admin_only", message: "Only an admin chooses where a pipeline runs." }); return; }
  const id = String(req.params.id);
  const p = EZPipelineController.instance.targets.find((t) => t.id === id);
  if (!p) { res.status(404).json({ error: "no_such_pipeline", message: "No such pipeline." }); return; }
  const runnerId = req.body?.runnerId;
  if (runnerId !== null && typeof runnerId !== "string") { res.status(400).json({ error: "invalid_runner", message: "Send runnerId: a computer's id, or null for this server." }); return; }
  try {
    setPlacement(p.id, runnerId, me);
    res.json({ ok: true, runsOn: runnerId ? { id: runnerId, name: getRunner(runnerId)?.name ?? null } : null });
  } catch (e) { fail(res, e, "change where it runs"); }
});

export default router;
