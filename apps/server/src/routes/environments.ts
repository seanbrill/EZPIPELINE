/**
 * Environments (2.1.0, design f180).
 *
 *   GET    /environments                         everywhere's, each group's, and names no list has
 *   PUT    /environments   { group?, name, color }        add one, or colour it differently for a group
 *   POST   /environments/rename { group?, name, to }      rename it, and in every pipeline that wears it
 *   DELETE /environments   { group?, name }               take it out (a group's colour: back to the one above)
 *
 * Anyone signed in reads them (every tag needs its colour). Everywhere's are
 * changed by admins; a group's by whoever may change that group.
 */
import { Router, Request, Response } from "express";
import { authenticateToken } from "../middleware/auth.js";
import { PermissionsService } from "../services/PermissionsService.js";
import { cleanScope, list, put, remove, rename } from "../services/environments.js";
import { errorCode } from "./errorCode.js";

const router = Router();
const perms = PermissionsService.getInstance();
const user = (req: Request) => (req as any).user as { id: number; isAdmin?: boolean; username?: string };
const fail = (res: Response, e: any) => res.status(e?.status ?? 500).json({ error: errorCode(e?.status ?? 500), message: e?.message ?? String(e) });

function scopeFor(req: Request): string {
  const u = user(req);
  const scope = cleanScope(req.body?.group);
  const ok = scope ? (u.isAdmin || perms.isAdmin(u.id) || perms.checkAccess(u.id, scope, "write")) : (u.isAdmin || perms.isAdmin(u.id));
  if (!ok) throw Object.assign(new Error(scope ? `Changing ${scope}'s environments needs edit rights on it.` : "Only an admin changes the environments everywhere."), { status: 403 });
  return scope;
}


router.get("/environments", authenticateToken, (_req, res) => {
  try { res.json(list()); } catch (e) { fail(res, e); }
});

router.put("/environments", authenticateToken, (req, res) => {
  try {
    const scope = scopeFor(req);
    const row = put(scope, req.body?.name, req.body?.color);
    res.json({ record: row, ...list() });
  } catch (e) { fail(res, e); }
});

router.post("/environments/rename", authenticateToken, (req, res) => {
  try {
    const scope = scopeFor(req);
    const r = rename(scope, String(req.body?.name ?? ""), String(req.body?.to ?? ""));
    res.json({ ...r, ...list() });
  } catch (e) { fail(res, e); }
});

router.delete("/environments", authenticateToken, (req, res) => {
  try {
    const scope = scopeFor(req);
    remove(scope, String(req.body?.name ?? ""));
    res.json(list());
  } catch (e) { fail(res, e); }
});

export default router;
