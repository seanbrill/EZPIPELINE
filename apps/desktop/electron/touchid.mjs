// Touch ID (2.2.0, f191): a page asks, the Mac asks the person, and the app tells the server on
// this computer that it passed (POST /api/desktop/vouch, with the token only this app has). The
// server then accepts that challenge for signing in, a gate, or a check before a run.
//
// Only for the page that server serves: a server elsewhere never gets this app's word, and a
// page elsewhere cannot ask for it. Electron is passed in, so this runs under `node --test`.

/** A challenge id the server made (16 random bytes, base64url). */
const CHALLENGE = /^[\w-]{8,128}$/;

/**
 * @param {{
 *   mac: boolean,
 *   server: () => ({ origin: string, token: string, running: boolean } | null),
 *   local: () => boolean,
 *   canPrompt: () => boolean,
 *   prompt: (reason: string) => Promise<void>,
 *   fetch?: typeof fetch,
 * }} deps
 */
export function createTouchId({ mac, server, local, canPrompt, prompt, fetch: get = fetch }) {
  /** The page the server on this computer serves, shown in this app's window. */
  const fromLocalPage = (url) => {
    const s = server();
    return !!s?.running && local() && (url === s.origin || String(url ?? "").startsWith(`${s.origin}/`));
  };
  const able = () => { try { return canPrompt(); } catch { return false; } };

  return {
    /** Whether a page may offer Touch ID. */
    can: (url) => mac && fromLocalPage(url) && able(),

    /** Ask the person; on a pass, vouch for the challenge. `{ ok, message? }`. */
    async ask(url, reason, challengeId) {
      if (!mac || !fromLocalPage(url)) return { ok: false, message: "Touch ID is for EZPipeline on this computer, in its app." };
      if (!able()) return { ok: false, message: "Touch ID is not set up on this Mac, or it is locked. Use your password, or a passkey." };
      if (typeof challengeId !== "string" || !CHALLENGE.test(challengeId)) return { ok: false, message: "That request was not right. Try again." };
      // macOS says "EZPipeline is trying to <reason>."
      const why = String(reason ?? "").replace(/\s+/g, " ").trim().slice(0, 120) || "confirm it is you";
      try { await prompt(why); } catch { return { ok: false, message: "Touch ID was cancelled, or it did not match." }; }
      const s = server();
      if (!s?.running) return { ok: false, message: "EZPipeline on this computer stopped. Try again when it is running." };
      try {
        const r = await get(`${s.origin}/api/desktop/vouch`, {
          method: "POST",
          headers: { "x-ezp-desktop-token": s.token, "content-type": "application/json" },
          body: JSON.stringify({ challengeId }),
          signal: AbortSignal.timeout(4000),
        });
        const j = await r.json().catch(() => ({}));
        return j.ok ? { ok: true } : { ok: false, message: "That request ran out. Try again." };
      } catch { return { ok: false, message: "Could not reach EZPipeline on this computer." }; }
    },
  };
}
