/**
 * Your webhooks (Settings › Webhooks, design f200; services/webhooks.ts).
 *
 *   GET    /me/webhooks                         yours, each with its last delivery; and the events
 *   POST   /me/webhooks                         { url, events, pipelines? } → { webhook, secret } (the secret once)
 *   PATCH  /me/webhooks/:id                     { url?, events?, pipelines?, enabled?, newSecret? } → { webhook, secret? }
 *   DELETE /me/webhooks/:id
 *   GET    /me/webhooks/:id/deliveries          the last 50
 *   POST   /me/webhooks/:id/test                a "ping", now → { delivery }
 *   POST   /me/webhooks/:id/deliveries/:d/redeliver   send one again, now → { delivery }
 *
 * A token that may change Runs can make one (tokenScopes.ts); it is then that token's, and
 * goes when the token is revoked. A token sees and changes only the ones it made; signed in,
 * a person sees all of theirs.
 */
import { Router } from "express";
import { authenticateToken } from "../middleware/auth.js";
import { createWebhook, deleteWebhook, EVENT_INFO, listDeliveries, listWebhooks, redeliver, sendTest, updateWebhook } from "../services/webhooks.js";
import { errorCode } from "./errorCode.js";

const router = Router();
const who = (req: any) => ({ userId: Number(req.user.id), tokenId: req.user?.viaToken?.id ?? null });
const fail = (res: any, e: any, what: string) => res.status(e?.status ?? 500).json({ error: errorCode(e?.status ?? 500), message: e?.status ? e.message : `Could not ${what}.` });

router.get("/me/webhooks", authenticateToken, (req, res) => {
  res.json({ webhooks: listWebhooks(who(req)), events: EVENT_INFO });
});

router.post("/me/webhooks", authenticateToken, (req, res) => {
  try {
    res.status(201).json(createWebhook(who(req), req.body ?? {}));
  } catch (e) { fail(res, e, "add the webhook"); }
});

router.patch("/me/webhooks/:id", authenticateToken, (req, res) => {
  try {
    const r = updateWebhook(who(req), Number(req.params.id), req.body ?? {});
    if (!r) { res.status(404).json({ error: "no_such_webhook", message: "No such webhook." }); return; }
    res.json(r);
  } catch (e) { fail(res, e, "change the webhook"); }
});

router.delete("/me/webhooks/:id", authenticateToken, (req, res) => {
  if (!deleteWebhook(who(req), Number(req.params.id))) { res.status(404).json({ error: "no_such_webhook", message: "No such webhook." }); return; }
  res.json({ ok: true });
});

router.get("/me/webhooks/:id/deliveries", authenticateToken, (req, res) => {
  const list = listDeliveries(who(req), Number(req.params.id));
  if (!list) { res.status(404).json({ error: "no_such_webhook", message: "No such webhook." }); return; }
  res.json({ deliveries: list });
});

router.post("/me/webhooks/:id/test", authenticateToken, async (req, res) => {
  try {
    const d = await sendTest(who(req), Number(req.params.id));
    if (!d) { res.status(404).json({ error: "no_such_webhook", message: "No such webhook." }); return; }
    res.json({ delivery: d });
  } catch (e) { fail(res, e, "send the test"); }
});

router.post("/me/webhooks/:id/deliveries/:delivery/redeliver", authenticateToken, async (req, res) => {
  try {
    const d = await redeliver(who(req), Number(req.params.id), String(req.params.delivery));
    if (!d) { res.status(404).json({ error: "no_such_delivery", message: "No such delivery." }); return; }
    res.json({ delivery: d });
  } catch (e) { fail(res, e, "send it again"); }
});

export default router;
