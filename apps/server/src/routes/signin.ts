/**
 * Signing in, and checking it is you (2.2.0, designs f189–f191). services/signin.ts keeps it.
 *
 *   Account › Sign-in
 *   GET    /me/sign-in                    what this person has: app, passkeys, Touch ID, email codes
 *   POST   /me/totp/start                 a new authenticator secret (and its otpauth:// link for the QR)
 *   POST   /me/totp/confirm               the app's first code: on, with 8 recovery codes (shown once)
 *   POST   /me/totp/recovery              new recovery codes, with a code from it (shown once)
 *   DELETE /me/totp                       off, with a code from it (or a recovery code)
 *   POST   /me/passkeys/options           to add a passkey: what navigator.credentials.create() needs
 *   POST   /me/passkeys                   the new passkey
 *   PATCH  /me/passkeys/:id               rename it
 *   DELETE /me/passkeys/:id               remove it
 *   PUT    /me/touch-id                   Touch ID in this app, on (after a Touch ID) or off
 *
 *   Signing in
 *   POST   /login/second                  the second step after a password: an authenticator code (or emailed)
 *   POST   /login/second/email            email a code instead
 *   POST   /login/passkey/options         a challenge for "Sign in with a passkey"
 *   POST   /login/passkey                 the passkey's answer: signed in
 *   GET    /login/touch-id                the desktop app: who may sign in with Touch ID here
 *   POST   /login/touch-id/challenge      a challenge for the app to vouch for
 *   POST   /login/touch-id                signed in, once the app said Touch ID passed
 *
 *   Verifying it is you, now (a gate, or a pipeline that asks before it runs)
 *   POST   /verify/passkey/options        a challenge for this person's passkeys
 *   POST   /verify/touch-id/challenge     a challenge for the app to vouch for
 *   POST   /verify/email                  email this person a code
 *   POST   /builds/:id/answer             answer the gate a run waits at
 *   POST   /pipelines/:id/proof           a proof for starting a run (2 minutes, one run): { check, …how }
 *
 *   POST   /desktop/vouch                 the desktop app: Touch ID passed for a challenge
 *
 * Only a person, signed in, does any of this: never an API token, an agent, or the assistant.
 */
import { Router, type Request, type Response } from "express";
import jwt from "jsonwebtoken";
import { v4 as uuidv4 } from "uuid";
import { authenticateToken } from "../middleware/auth.js";
import { DatabaseService } from "../services/Database.js";
import { JWT_SECRET } from "../config/secret.js";
import { AUTH_CONFIG } from "../config/index.js";
import EZPipelineController, { ApprovalError } from "../controllers/EZPipelineController.js";
import { PermissionsService } from "../services/PermissionsService.js";
import { EmailService } from "../services/EmailService.js";
import { MailService } from "../services/mail/index.js";
import { readSetup } from "../services/setup.js";
import { startedByDesktop } from "../services/phone/desktopLink.js";
import { isDesktop } from "./desktop.js";
import Logger from "../controllers/Logger.js";
import {
  addPasskey, checkMailedCode, checkTotp, confirmTotp, hasTotp, issueProof, newChallenge, newMailedCode, passkeyById,
  passkeysOf, removePasskey, removeTotp, renamePasskey, renewRecoveryCodes, setTouchId, startTotp, takeChallenge, totpInfo, touchIdOn,
  touchIdPeople, usedPasskey, userHandle, vouch, waitFor, type Method,
} from "../services/signin.js";
import { BuildService } from "../services/BuildService.js";
import { otpauthUrl } from "../services/totp.js";
import { ALGS, rpFor, verifyAssertion, verifyRegistration, WebAuthnError, type Alg } from "../services/webauthn.js";
import { errorCode } from "./errorCode.js";

const router = Router();
const db = () => DatabaseService.getInstance().getDb();
const instanceName = () => { try { return readSetup().instance.name || "EZPipeline"; } catch { return "EZPipeline"; } };

interface Person { id: number; username: string; isAdmin?: boolean; display_name?: string | null; email?: string | null; viaToken?: unknown; scope?: string }
const personOf = (req: Request) => (req as Request & { user?: Person }).user;

/** Refuse anything but a person signed in, in the app: why, or null. */
export function notAPerson(req: Request): string | null {
  const u = personOf(req);
  if (!u) return "Sign in first.";
  if (u.viaToken) return "An API token cannot do this: only a person, signed in, can.";
  if (u.scope) return "Finish signing in first.";
  if (req.body?.via === "assistant") return "The assistant cannot do this: only you can, yourself.";
  return null;
}

function person(req: Request, res: Response): Person | null {
  const why = notAPerson(req);
  if (why) { res.status(403).json({ error: errorCode(403), message: why }); return null; }
  return personOf(req)!;
}

/** The page's own address, as the browser sent it, for a passkey. */
const rpOf = (req: Request) => rpFor(req.get("origin") ?? null);

const NO_RP = "Passkeys need a secure address: https, or localhost on this computer. This page is on an IP address or plain http.";

/** A sign-in, as /login gives one. */
function signedIn(res: Response, user: { id: number; username: string; is_admin: number; can_manage_users: number }, remember: boolean, extra: Record<string, unknown> = {}) {
  const isAdmin = user.is_admin === 1;
  const canManageUsers = user.can_manage_users === 1;
  const token = jwt.sign({ username: user.username, id: user.id, isAdmin, canManageUsers }, JWT_SECRET, { expiresIn: remember ? "30d" : "24h" });
  res.json({ token, username: user.username, isAdmin, canManageUsers, ...extra });
}

const userRow = (id: number) => db().prepare("SELECT * FROM users WHERE id = ?").get(id) as any;

/** A passkey's answer, checked against a challenge: whose it is, or why not. */
function checkPasskey(req: Request, purpose: "sign-in" | "verify", userId: number | null): { userId: number; userVerified: boolean } | { error: string } {
  const { challengeId, response } = req.body ?? {};
  const c = takeChallenge(challengeId, purpose, userId);
  if (!c || !c.origin || !c.rpId) return { error: "That request ran out. Try again." };
  const r = response ?? {};
  if (typeof r.id !== "string" || typeof r.clientDataJSON !== "string" || typeof r.authenticatorData !== "string" || typeof r.signature !== "string") return { error: "The browser's answer was not complete." };
  const row = passkeyById(r.id);
  if (!row || (userId !== null && row.user_id !== userId)) return { error: userId === null ? "This passkey is not one EZPipeline knows. Sign in with your password, then add it in Account › Sign-in." : "That passkey is not one of yours here." };
  if (row.rp_id !== c.rpId) return { error: `That passkey was made for ${row.rp_id}; this page is ${c.rpId}.` };
  try {
    const out = verifyAssertion(r, { jwk: JSON.parse(row.public_key), alg: row.alg as Alg, signCount: row.sign_count }, { challenge: c.challenge, origin: c.origin, rpId: c.rpId });
    usedPasskey(row.id, out.signCount);
    return { userId: row.user_id, userVerified: out.userVerified };
  } catch (e) {
    return { error: e instanceof WebAuthnError ? e.message : "The passkey's answer did not check out." };
  }
}

/** Touch ID through the desktop app: the challenge it vouched for, for a person who turned it on. */
function checkTouchId(req: Request, purpose: "sign-in" | "verify", userId: number): string | null {
  if (!startedByDesktop()) return "Touch ID is for EZPipeline on this computer, in its app.";
  if (!touchIdOn(userId)) return "Touch ID is off for this account. Turn it on in Account › Sign-in.";
  const c = takeChallenge(req.body?.challengeId, purpose, userId);
  if (!c?.vouched) return "Touch ID did not pass. Try again.";
  return null;
}

// ── Account › Sign-in ────────────────────────────────────────────────────────

router.get("/me/sign-in", authenticateToken, (req, res) => {
  const u = person(req, res); if (!u) return;
  const row = userRow(u.id);
  const rp = rpOf(req);
  res.json({
    totp: totpInfo(u.id),
    passkeys: passkeysOf(u.id).map((p) => ({ id: p.id, name: p.name, rpId: p.rp_id, createdAt: p.created_at, lastUsedAt: p.last_used_at, synced: p.backed_up === 1, here: !rp || p.rp_id === rp.rpId })),
    passkeysHere: rp ? rp.rpId : null,
    touchId: { available: startedByDesktop(), on: touchIdOn(u.id) },
    email: { on: row?.mfa_enabled === 1, address: !!row?.email, mail: MailService.getInstance().isConfigured() },
  });
});

router.post("/me/totp/start", authenticateToken, (req, res) => {
  const u = person(req, res); if (!u) return;
  const secret = startTotp(u.id);
  res.json({ secret, otpauth: otpauthUrl(instanceName(), u.username, secret) });
});

router.post("/me/totp/confirm", authenticateToken, (req, res) => {
  const u = person(req, res); if (!u) return;
  const codes = confirmTotp(u.id, req.body?.code);
  if (!codes) { res.status(400).json({ error: "wrong_code", message: "That code is not right. Type the 6 digits the app shows now." }); return; }
  Logger.getInstance().info(`${u.username} added an authenticator app`);
  res.json({ recoveryCodes: codes });
});

router.post("/me/totp/recovery", authenticateToken, (req, res) => {
  const u = person(req, res); if (!u) return;
  const r = checkTotp(u.id, req.body?.code);
  if (r === "wait") { res.status(429).json({ error: errorCode(429), message: `Too many wrong codes. Try again in ${Math.ceil(waitFor(`totp:${u.id}`) / 60)} minutes.` }); return; }
  if (!r) { res.status(400).json({ error: "wrong_code", message: "That code is not right. Type a code from the app, or a recovery code." }); return; }
  const codes = renewRecoveryCodes(u.id);
  if (!codes) { res.status(409).json({ error: "no_authenticator", message: "You have no authenticator app." }); return; }
  Logger.getInstance().info(`${u.username} made new recovery codes`);
  res.json({ recoveryCodes: codes });
});

router.delete("/me/totp", authenticateToken, (req, res) => {
  const u = person(req, res); if (!u) return;
  const r = checkTotp(u.id, req.body?.code);
  if (r === "wait") { res.status(429).json({ error: errorCode(429), message: `Too many wrong codes. Try again in ${Math.ceil(waitFor(`totp:${u.id}`) / 60)} minutes.` }); return; }
  if (!r) { res.status(400).json({ error: "wrong_code", message: "That code is not right. Type a code from the app, or a recovery code." }); return; }
  removeTotp(u.id);
  Logger.getInstance().info(`${u.username} removed their authenticator app`);
  res.json({ ok: true });
});

router.post("/me/passkeys/options", authenticateToken, (req, res) => {
  const u = person(req, res); if (!u) return;
  const rp = rpOf(req);
  if (!rp) { res.status(409).json({ error: errorCode(409), message: NO_RP }); return; }
  const { id, challenge } = newChallenge("register", u.id, rp);
  const row = userRow(u.id);
  res.json({
    challengeId: id,
    options: {
      challenge,
      rp: { name: instanceName(), id: rp.rpId },
      user: { id: userHandle(u.id), name: u.username, displayName: row?.display_name || u.username },
      pubKeyCredParams: ALGS.map((alg) => ({ type: "public-key", alg })),
      authenticatorSelection: { residentKey: "preferred", requireResidentKey: false, userVerification: "preferred" },
      attestation: "none",
      timeout: 120_000,
      excludeCredentials: passkeysOf(u.id).filter((p) => p.rp_id === rp.rpId).map((p) => ({ type: "public-key", id: p.id })),
    },
  });
});

router.post("/me/passkeys", authenticateToken, (req, res) => {
  const u = person(req, res); if (!u) return;
  const c = takeChallenge(req.body?.challengeId, "register", u.id);
  if (!c || !c.origin || !c.rpId) { res.status(400).json({ error: "challenge_expired", message: "That request ran out. Try again." }); return; }
  const r = req.body?.response ?? {};
  if (typeof r.clientDataJSON !== "string" || typeof r.attestationObject !== "string") { res.status(400).json({ error: "incomplete_answer", message: "The browser's answer was not complete." }); return; }
  try {
    const p = verifyRegistration(r, { challenge: c.challenge, origin: c.origin, rpId: c.rpId });
    if (passkeyById(p.id)) { res.status(409).json({ error: "passkey_exists", message: "That passkey is added already." }); return; }
    const name = typeof req.body?.name === "string" && req.body.name.trim() ? req.body.name.trim() : "Passkey";
    addPasskey(u.id, { id: p.id, name, rpId: c.rpId, jwk: p.jwk, alg: p.alg, signCount: p.signCount, backedUp: p.backedUp });
    Logger.getInstance().info(`${u.username} added a passkey (${name}) for ${c.rpId}`);
    res.json({ id: p.id, name });
  } catch (e) {
    res.status(400).json({ error: errorCode(400), message: e instanceof WebAuthnError || e instanceof Error ? e.message : "The passkey did not check out." });
  }
});

router.patch("/me/passkeys/:id", authenticateToken, (req, res) => {
  const u = person(req, res); if (!u) return;
  const name = typeof req.body?.name === "string" ? req.body.name.trim() : "";
  if (!name) { res.status(400).json({ error: "name_required", message: "Give it a name." }); return; }
  if (!renamePasskey(u.id, String(req.params.id), name)) { res.status(404).json({ error: "no_such_passkey", message: "No such passkey." }); return; }
  res.json({ ok: true });
});

router.delete("/me/passkeys/:id", authenticateToken, (req, res) => {
  const u = person(req, res); if (!u) return;
  if (!removePasskey(u.id, String(req.params.id))) { res.status(404).json({ error: "no_such_passkey", message: "No such passkey." }); return; }
  Logger.getInstance().info(`${u.username} removed a passkey`);
  res.json({ ok: true });
});

router.put("/me/touch-id", authenticateToken, (req, res) => {
  const u = person(req, res); if (!u) return;
  if (!startedByDesktop()) { res.status(409).json({ error: "desktop_only", message: "Touch ID is for EZPipeline on this computer, in its app." }); return; }
  if (req.body?.on === true) {
    // Turning it on asks for Touch ID once, so it is the person at this Mac who says so.
    const c = takeChallenge(req.body?.challengeId, "verify", u.id);
    if (!c?.vouched) { res.status(400).json({ error: "touch_id_failed", message: "Touch ID did not pass. Try again." }); return; }
    setTouchId(u.id, true);
  } else setTouchId(u.id, false);
  res.json({ on: touchIdOn(u.id) });
});

// ── Signing in ───────────────────────────────────────────────────────────────

/** After the password, for someone with an authenticator app: a ticket for the second step, 5 minutes. */
export function secondStepTicket(userId: number, remember: boolean): string {
  return jwt.sign({ scope: "second-step", uid: userId, rem: remember ? 1 : 0 }, JWT_SECRET, { expiresIn: 300 });
}

function ticketOf(req: Request): { uid: number; rem: number } | null {
  try {
    const d = jwt.verify(String(req.body?.ticket ?? ""), JWT_SECRET) as { scope?: string; uid?: number; rem?: number };
    return d.scope === "second-step" && typeof d.uid === "number" ? { uid: d.uid, rem: d.rem ?? 0 } : null;
  } catch { return null; }
}

router.post("/login/second", (req, res) => {
  const t = ticketOf(req);
  if (!t) { res.status(401).json({ error: "sign_in_expired", message: "That sign-in ran out. Start again with your password." }); return; }
  const user = userRow(t.uid);
  if (!user) { res.status(401).json({ error: "no_such_user", message: "That account no longer exists." }); return; }
  let ok = false;
  if (req.body?.method === "email") ok = checkMailedCode(user.id, req.body?.code);
  else {
    const r = checkTotp(user.id, req.body?.code);
    if (r === "wait") { res.status(429).json({ error: errorCode(429), message: `Too many wrong codes. Try again in ${Math.ceil(waitFor(`totp:${user.id}`) / 60)} minutes.` }); return; }
    ok = !!r;
  }
  if (!ok) { res.status(401).json({ error: "wrong_code", message: "That code is not right." }); return; }
  let deviceToken: string | undefined;
  if (req.body?.rememberMe) {
    deviceToken = uuidv4();
    db().prepare("INSERT INTO user_devices (user_id, device_token, device_name) VALUES (?, ?, ?)").run(user.id, deviceToken, "Browser");
  }
  signedIn(res, user, t.rem === 1, deviceToken ? { deviceToken } : {});
});

router.post("/login/second/email", async (req, res) => {
  const t = ticketOf(req);
  if (!t) { res.status(401).json({ error: "sign_in_expired", message: "That sign-in ran out. Start again with your password." }); return; }
  const user = userRow(t.uid);
  if (!user?.email || !MailService.getInstance().isConfigured()) { res.status(409).json({ error: "email_unavailable", message: "No code can be emailed: mail is not set up, or the account has no email." }); return; }
  await EmailService.getInstance().sendMFACode(user.email, newMailedCode(user.id));
  res.json({ sent: String(user.email).replace(/^(.)(.*)(@.*)$/, "$1•••$3") });
});

router.post("/login/passkey/options", (req, res) => {
  const rp = rpOf(req);
  if (!rp) { res.status(409).json({ error: errorCode(409), message: NO_RP }); return; }
  const { id, challenge } = newChallenge("sign-in", null, rp);
  res.json({ challengeId: id, options: { challenge, rpId: rp.rpId, userVerification: "preferred", timeout: 120_000, allowCredentials: [] } });
});

router.post("/login/passkey", (req, res) => {
  if (!AUTH_CONFIG.required) { res.status(409).json({ error: "sign_in_off", message: "Sign-in is off on this instance." }); return; }
  const r = checkPasskey(req, "sign-in", null);
  if ("error" in r) { res.status(401).json({ error: errorCode(401), message: r.error }); return; }
  const user = userRow(r.userId);
  if (!user) { res.status(401).json({ error: "no_such_user", message: "That account no longer exists." }); return; }
  // A passkey that did not check who was there is one thing, not two: the second step still applies.
  if (!r.userVerified && hasTotp(user.id)) {
    res.json({ twoStep: true, ticket: secondStepTicket(user.id, !!req.body?.remember), username: user.username });
    return;
  }
  signedIn(res, user, !!req.body?.remember);
});

/** The desktop app's sign-in page: who turned Touch ID on. Only to the app's own window, never over the Wi-Fi. */
router.get("/login/touch-id", (req, res) => {
  if (!startedByDesktop() || req.get("x-ezp-lan-key")) { res.json({ people: [] }); return; }
  res.json({ people: touchIdPeople().map((p) => ({ username: p.username, name: p.displayName || p.username })) });
});

router.post("/login/touch-id/challenge", (req, res) => {
  if (!startedByDesktop() || req.get("x-ezp-lan-key")) { res.status(409).json({ error: "desktop_only", message: "Touch ID is for EZPipeline on this computer, in its app." }); return; }
  const { id } = newChallenge("sign-in", null, null);
  res.json({ challengeId: id });
});

router.post("/login/touch-id", (req, res) => {
  if (!startedByDesktop() || req.get("x-ezp-lan-key")) { res.status(409).json({ error: "desktop_only", message: "Touch ID is for EZPipeline on this computer, in its app." }); return; }
  const user = db().prepare("SELECT * FROM users WHERE username = ?").get(String(req.body?.username ?? "")) as any;
  if (!user || !touchIdOn(user.id)) { res.status(401).json({ error: "touch_id_off", message: "Touch ID is not on for that account." }); return; }
  const c = takeChallenge(req.body?.challengeId, "sign-in", null);
  if (!c?.vouched) { res.status(401).json({ error: "touch_id_failed", message: "Touch ID did not pass. Try again." }); return; }
  signedIn(res, user, !!req.body?.remember);
});

router.post("/desktop/vouch", (req, res) => {
  if (!isDesktop(req)) { res.status(404).json({ error: "not_found", message: "Not found" }); return; }
  res.json({ ok: vouch(req.body?.challengeId) });
});

// ── Verifying it is you, now ─────────────────────────────────────────────────

router.post("/verify/passkey/options", authenticateToken, (req, res) => {
  const u = person(req, res); if (!u) return;
  const rp = rpOf(req);
  if (!rp) { res.status(409).json({ error: errorCode(409), message: NO_RP }); return; }
  const mine = passkeysOf(u.id).filter((p) => p.rp_id === rp.rpId);
  if (!mine.length) { res.status(409).json({ error: errorCode(409), message: `You have no passkey for ${rp.rpId} yet. Add one in Account › Sign-in.` }); return; }
  const { id, challenge } = newChallenge("verify", u.id, rp);
  res.json({ challengeId: id, options: { challenge, rpId: rp.rpId, userVerification: "required", timeout: 120_000, allowCredentials: mine.map((p) => ({ type: "public-key", id: p.id })) } });
});

router.post("/verify/touch-id/challenge", authenticateToken, (req, res) => {
  const u = person(req, res); if (!u) return;
  if (!startedByDesktop() || req.get("x-ezp-lan-key")) { res.status(409).json({ error: "desktop_only", message: "Touch ID is for EZPipeline on this computer, in its app." }); return; }
  const { id } = newChallenge("verify", u.id, null);
  res.json({ challengeId: id });
});

router.post("/verify/email", authenticateToken, async (req, res) => {
  const u = person(req, res); if (!u) return;
  const row = userRow(u.id);
  if (!row?.email || !MailService.getInstance().isConfigured()) { res.status(409).json({ error: "email_unavailable", message: "No code can be emailed: mail is not set up, or your account has no email." }); return; }
  await EmailService.getInstance().sendMFACode(row.email, newMailedCode(u.id));
  res.json({ sent: String(row.email).replace(/^(.)(.*)(@.*)$/, "$1•••$3") });
});

/** A code (app, recovery or emailed), a passkey, or Touch ID: which was checked, or why not. */
function verifyNow(req: Request, u: Person, want: "mfa" | "passkey"): { ok: true } | { ok: false; status: number; error: string } {
  const b = req.body ?? {};
  if (want === "mfa") {
    if (b.method === "email") return checkMailedCode(u.id, b.code) ? { ok: true } : { ok: false, status: 401, error: "That code is not right, or it ran out. Email a new one." };
    if (!hasTotp(u.id)) return { ok: false, status: 409, error: "You have no authenticator app yet. Add one in Account › Sign-in, or email yourself a code." };
    const r = checkTotp(u.id, b.code);
    if (r === "wait") return { ok: false, status: 429, error: `Too many wrong codes. Try again in ${Math.ceil(waitFor(`totp:${u.id}`) / 60)} minutes.` };
    return r ? { ok: true } : { ok: false, status: 401, error: "That code is not right. Type the 6 digits the app shows now." };
  }
  if (b.method === "touch-id") {
    const why = checkTouchId(req, "verify", u.id);
    return why ? { ok: false, status: 401, error: why } : { ok: true };
  }
  const r = checkPasskey(req, "verify", u.id);
  if ("error" in r) return { ok: false, status: 401, error: r.error };
  return r.userVerified ? { ok: true } : { ok: false, status: 401, error: "The passkey did not check who you are (no Touch ID, face or PIN). Try again." };
}

router.post("/builds/:id/answer", authenticateToken, async (req, res) => {
  const u = person(req, res); if (!u) return;
  const buildId = String(req.params.id);
  const build = BuildService.getInstance().getBuild(buildId);
  if (!build) { res.status(404).json({ error: "no_such_run", message: "No such run." }); return; }
  if (!PermissionsService.getInstance().checkPermission(u.id, build.target, "run")) { res.status(403).json({ error: errorCode(403), message: `You may not answer for ${build.target}: answering needs permission to run it.` }); return; }
  const pipeline = EZPipelineController.instance.targets.find((t) => t.id === build.target);
  const gate = pipeline?.steps.find((s) => s.name === req.body?.step);
  let verified: "mfa" | "passkey" | undefined;
  if (gate?.type === "mfa" || gate?.type === "passkey") {
    const v = verifyNow(req, u, gate.type);
    if (!v.ok) { res.status(v.status).json({ error: errorCode(v.status), message: v.error }); return; }
    verified = gate.type;
  }
  try {
    const r = await Promise.race([
      EZPipelineController.instance.answerGate(buildId, { username: u.username ?? String(u.id), userId: u.id }, { step: String(req.body?.step ?? ""), answer: typeof req.body?.answer === "string" ? req.body.answer : undefined, verified }),
      // The run goes on after the answer: wait for the answer only.
      new Promise<{ stopped: boolean }>((r) => setTimeout(() => r({ stopped: false }), 1500)),
    ]);
    res.json({ ok: true, stopped: r.stopped });
  } catch (e) {
    if (e instanceof ApprovalError) { res.status(e.code === "not_found" ? 404 : e.code === "wrong_answer" ? 400 : 409).json({ error: errorCode(e.code === "not_found" ? 404 : e.code === "wrong_answer" ? 400 : 409), message: e.message }); return; }
    Logger.getInstance().error(`Answering ${buildId}: ${e}`);
    res.status(500).json({ error: errorCode(500), message: e instanceof Error ? e.message : String(e) });
  }
});

/** One check before a run starts (S2–S4): a proof the run request carries. */
router.post("/pipelines/:id/proof", authenticateToken, (req, res) => {
  const u = person(req, res); if (!u) return;
  const pipeline = EZPipelineController.instance.targets.find((t) => t.id === req.params.id || t.appName === req.params.id);
  if (!pipeline) { res.status(404).json({ error: "no_such_pipeline", message: "No such pipeline." }); return; }
  if (!PermissionsService.getInstance().checkPermission(u.id, pipeline.id, "run")) { res.status(403).json({ error: errorCode(403), message: `You may not run ${pipeline.appName}.` }); return; }
  // `check` is what is being checked; `method` (verifyNow) is how: a code by email, Touch ID.
  const method = req.body?.check as Method;
  if (method === "phrase") {
    const want = pipeline.safety?.typeToConfirm;
    const norm = (x: unknown) => String(x ?? "").trim().replace(/\s+/g, " ").toLocaleLowerCase();
    if (!want || norm(req.body?.phrase) !== norm(want)) { res.status(400).json({ error: "wrong_phrase", message: "That is not the phrase. Type it as it is shown." }); return; }
  } else if (method === "mfa" || method === "passkey") {
    const v = verifyNow(req, u, method);
    if (!v.ok) { res.status(v.status).json({ error: errorCode(v.status), message: v.error }); return; }
  } else { res.status(400).json({ error: "invalid_check", message: "The check is mfa, passkey or phrase." }); return; }
  res.json({ proof: issueProof(u.id, pipeline.id, method) });
});

export default router;
