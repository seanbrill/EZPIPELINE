/**
 * Checking it is you, now (2.2.0, f189–f191): an authenticator code, a passkey, or Touch ID in
 * the desktop app. The browser's passkey API speaks ArrayBuffers; the server speaks base64url.
 */
import { api } from './api';
import { desktop } from './desktop';

export interface SignInInfo {
  totp: { on: boolean; since: string | null; recoveryLeft: number };
  passkeys: Array<{ id: string; name: string; rpId: string; createdAt: string; lastUsedAt: string | null; synced: boolean; here: boolean }>;
  /** The site passkeys belong to on this page, or null when the page cannot use them (an IP, plain http). */
  passkeysHere: string | null;
  touchId: { available: boolean; on: boolean };
  email: { on: boolean; address: boolean; mail: boolean };
}

export const signInInfo = () => api<SignInInfo>('/me/sign-in');

/** What a code or a passkey sends: to a gate (/builds/:id/answer) or for a proof (/pipelines/:id/proof). */
export type CodeAnswer = { method: 'totp' | 'email'; code: string };
export type KeyAnswer = { method: 'passkey'; challengeId: string; response: AssertionJson } | { method: 'touch-id'; challengeId: string };

export interface AssertionJson { id: string; clientDataJSON: string; authenticatorData: string; signature: string; userHandle: string | null }

export const b64url = (buf: ArrayBuffer | Uint8Array): string => {
  const bytes = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
  let s = '';
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
};

export const fromB64url = (s: string): Uint8Array<ArrayBuffer> => {
  const b = atob(s.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((s.length + 3) % 4));
  const out = new Uint8Array(new ArrayBuffer(b.length));
  for (let i = 0; i < b.length; i++) out[i] = b.charCodeAt(i);
  return out;
};

export const passkeysWork = () => typeof window !== 'undefined' && !!window.PublicKeyCredential && window.isSecureContext;

/** Touch ID through the desktop app: on, in the app that runs this instance, on a Mac. */
export const touchIdHere = (info: SignInInfo | null | undefined) => !!desktop?.touchId && desktop.platform === 'darwin' && !!info?.touchId.available && info.touchId.on;

/** The people of a passkey "no": cancelled, timed out, or nothing on this device. */
function passkeyError(e: unknown): Error {
  const n = (e as { name?: string })?.name;
  if (n === 'NotAllowedError') return new Error('The passkey was cancelled, or it took too long.');
  if (n === 'InvalidStateError') return new Error('That passkey is added already.');
  if (n === 'SecurityError') return new Error('This page’s address cannot use passkeys. Open EZPipeline at its https address, or at localhost on this computer.');
  return e instanceof Error ? e : new Error(String(e));
}

interface GetOptions { challenge: string; rpId: string; userVerification?: UserVerificationRequirement; timeout?: number; allowCredentials?: Array<{ type: 'public-key'; id: string }> }

/** Ask the browser for a passkey, with options the server gave. */
export async function getPasskey(o: GetOptions): Promise<AssertionJson> {
  let cred: Credential | null;
  try {
    cred = await navigator.credentials.get({
      publicKey: {
        challenge: fromB64url(o.challenge),
        rpId: o.rpId,
        userVerification: o.userVerification ?? 'preferred',
        timeout: o.timeout,
        allowCredentials: (o.allowCredentials ?? []).map((c) => ({ type: 'public-key' as const, id: fromB64url(c.id) })),
      },
    });
  } catch (e) { throw passkeyError(e); }
  const c = cred as PublicKeyCredential | null;
  if (!c) throw new Error('No passkey answered.');
  const r = c.response as AuthenticatorAssertionResponse;
  return {
    id: c.id,
    clientDataJSON: b64url(r.clientDataJSON),
    authenticatorData: b64url(r.authenticatorData),
    signature: b64url(r.signature),
    userHandle: r.userHandle ? b64url(r.userHandle) : null,
  };
}

interface CreateOptions {
  challenge: string;
  rp: { name: string; id: string };
  user: { id: string; name: string; displayName: string };
  pubKeyCredParams: Array<{ type: 'public-key'; alg: number }>;
  authenticatorSelection?: AuthenticatorSelectionCriteria;
  attestation?: AttestationConveyancePreference;
  timeout?: number;
  excludeCredentials?: Array<{ type: 'public-key'; id: string }>;
}

/** Make a new passkey, with options the server gave. */
export async function createPasskey(o: CreateOptions): Promise<{ clientDataJSON: string; attestationObject: string }> {
  let cred: Credential | null;
  try {
    cred = await navigator.credentials.create({
      publicKey: {
        challenge: fromB64url(o.challenge),
        rp: o.rp,
        user: { ...o.user, id: fromB64url(o.user.id) },
        pubKeyCredParams: o.pubKeyCredParams,
        authenticatorSelection: o.authenticatorSelection,
        attestation: o.attestation ?? 'none',
        timeout: o.timeout,
        excludeCredentials: (o.excludeCredentials ?? []).map((c) => ({ type: 'public-key' as const, id: fromB64url(c.id) })),
      },
    });
  } catch (e) { throw passkeyError(e); }
  const c = cred as PublicKeyCredential | null;
  if (!c) throw new Error('No passkey was made.');
  const r = c.response as AuthenticatorAttestationResponse;
  return { clientDataJSON: b64url(r.clientDataJSON), attestationObject: b64url(r.attestationObject) };
}

/** Prove it is you with a passkey (or Touch ID in the app): what to send with the answer. */
export async function verifyWithKey(info: SignInInfo | null, reason: string, prefer?: 'touch-id' | 'passkey'): Promise<KeyAnswer> {
  if (prefer !== 'passkey' && touchIdHere(info)) {
    const { challengeId } = await api<{ challengeId: string }>('/verify/touch-id/challenge', { method: 'POST' });
    const r = await desktop!.touchId!(reason, challengeId);
    if (!r.ok) throw new Error(r.message ?? 'Touch ID did not pass.');
    return { method: 'touch-id', challengeId };
  }
  const { challengeId, options } = await api<{ challengeId: string; options: GetOptions }>('/verify/passkey/options', { method: 'POST' });
  return { method: 'passkey', challengeId, response: await getPasskey(options) };
}
