/**
 * Things that are only yours (Settings › Personal).
 *
 *   GET    /me/tokens        your API tokens (never the token itself), with the areas and presets
 *   POST   /me/tokens        { name, grant, days|null } → the token, once ({ level } still works)
 *   PATCH  /me/tokens/:id    { grant }: change what it may do; the token stays the same
 *   DELETE /me/tokens/:id
 *   GET    /me/devices       browsers trusted to skip the email code
 *   DELETE /me/devices/:id
 *   GET    /admin/api-tokens     admin: everyone's, with whose (Settings › Tokens & agents, Other people's)
 *   DELETE /admin/api-tokens/:id admin: revoke anyone's, e.g. one that leaked
 */
import { Router } from "express";
import { authenticateToken } from "../middleware/auth.js";
import { createToken, grantFromRequest, grantOf, listTokens, revokeToken, updateTokenGrant } from "../services/apiTokens.js";
import { AREAS, parseGrant, presetOf, PRESETS, type Grant } from "../services/tokenScopes.js";
import { DatabaseService } from "../services/Database.js";
import { errorCode } from "./errorCode.js";

const router = Router();
const isAdmin = (req: any) => !!req.user?.isAdmin;
const view = (r: ReturnType<typeof listTokens>[number], admin: boolean) => {
  const grant = grantOf(r);
  return { id: r.id, name: r.name, last4: r.last4, level: r.level, grant, preset: presetOf(grant, admin), createdAt: r.created_at, lastUsedAt: r.last_used_at, expiresAt: r.expires_at };
};
/** The areas a person can grant (Admin only for admins) and the presets, so the picker has one source. */
const picker = (admin: boolean) => ({
  areas: AREAS.filter((a) => admin || a.section !== "Admin"),
  presets: PRESETS.map((p) => ({ id: p.id, label: p.label, desc: p.desc, grant: Object.fromEntries(Object.entries(p.grant).map(([k, v]) => [k, AREAS.find((a) => a.id === k)?.section === "Admin" && !admin ? 0 : v])) as Grant })),
});

router.get("/me/tokens", authenticateToken, (req, res) => {
  const admin = isAdmin(req);
  res.json({ tokens: listTokens((req as any).user.id).map((r) => view(r, admin)), ...picker(admin) });
});

router.post("/me/tokens", authenticateToken, (req, res) => {
  const { name, days } = req.body ?? {};
  try {
    const what = grantFromRequest(req.body ?? {});
    const grant = "level" in what ? what : parseGrant(what, { admin: isAdmin(req) });
    const { token, row } = createToken((req as any).user.id, String(name ?? ""), grant, days == null ? null : Number(days));
    res.status(201).json({ token, record: view(row, isAdmin(req)) });
  } catch (e: any) {
    res.status(e.status ?? 500).json({ error: errorCode(e.status ?? 500), message: e.status ? e.message : "Could not make the token." });
  }
});

router.patch("/me/tokens/:id", authenticateToken, (req, res) => {
  try {
    const grant = parseGrant(req.body?.grant, { admin: isAdmin(req) });
    const row = updateTokenGrant((req as any).user.id, Number(req.params.id), grant);
    if (!row) { res.status(404).json({ error: "no_such_token", message: "No such token." }); return; }
    res.json({ record: view(row, isAdmin(req)) });
  } catch (e: any) {
    res.status(e.status ?? 500).json({ error: errorCode(e.status ?? 500), message: e.status ? e.message : "Could not change the token." });
  }
});

router.delete("/me/tokens/:id", authenticateToken, (req, res) => {
  if (!revokeToken((req as any).user.id, Number(req.params.id))) { res.status(404).json({ error: "no_such_token", message: "No such token." }); return; }
  res.json({ ok: true });
});

router.get("/me/devices", authenticateToken, (req, res) => {
  const rows = DatabaseService.getInstance().getDb()
    .prepare("SELECT id, device_name, created_at, last_used_at FROM user_devices WHERE user_id = ? ORDER BY last_used_at DESC").all((req as any).user.id);
  res.json({ devices: rows });
});

router.delete("/me/devices/:id", authenticateToken, (req, res) => {
  const n = DatabaseService.getInstance().getDb().prepare("DELETE FROM user_devices WHERE id = ? AND user_id = ?").run(Number(req.params.id), (req as any).user.id).changes;
  if (!n) { res.status(404).json({ error: "no_such_browser", message: "No such browser." }); return; }
  res.json({ ok: true });
});

const adminOnly = (req: any, res: any, next: any) => { if (!req.user?.isAdmin) { res.status(403).json({ error: "admin_only", message: "Only an admin can see this." }); return; } next(); };

router.get("/admin/api-tokens", authenticateToken, adminOnly, (_req, res) => {
  const rows = DatabaseService.getInstance().getDb().prepare(
    `SELECT t.id, t.name, t.last4, t.level, t.scopes, t.created_at, t.last_used_at, t.expires_at, u.username, u.display_name, u.is_admin
     FROM api_tokens t JOIN users u ON u.id = t.user_id ORDER BY t.created_at DESC`).all() as any[];
  res.json({ tokens: rows.map((r) => { const grant = grantOf(r); return { id: r.id, name: r.name, last4: r.last4, level: r.level, grant, preset: presetOf(grant, r.is_admin === 1), createdAt: r.created_at, lastUsedAt: r.last_used_at, expiresAt: r.expires_at, owner: r.display_name || r.username, ownerUsername: r.username }; }), areas: AREAS });
});

router.delete("/admin/api-tokens/:id", authenticateToken, adminOnly, (req, res) => {
  const n = DatabaseService.getInstance().getDb().prepare("DELETE FROM api_tokens WHERE id = ?").run(Number(req.params.id)).changes;
  if (!n) { res.status(404).json({ error: "no_such_token", message: "No such token." }); return; }
  res.json({ ok: true });
});

export default router;
