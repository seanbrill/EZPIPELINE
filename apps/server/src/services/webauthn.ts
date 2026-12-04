/**
 * Passkeys (2.2.0, design f191 A1): checking what a browser's navigator.credentials gives back,
 * with node:crypto alone (W3C Web Authentication, level 2).
 *
 * Registration: the attestation object is CBOR; in it, the authenticator data carries the new
 * credential's id and its public key as a COSE key, kept here as a JWK. The attestation statement
 * is not checked (we ask for attestation "none": which maker's authenticator it is does not matter
 * here, only that the same one signs later).
 *
 * Sign-in: the authenticator signs its data followed by SHA-256 of the client data; the signature
 * is checked with the key kept at registration. Both check the challenge this server gave, the
 * origin the page is on, and that the relying party id is that origin's host name.
 */
import crypto from "crypto";

// ── CBOR (RFC 8949), the part WebAuthn uses ─────────────────────────────────

export type Cbor = number | bigint | string | boolean | null | undefined | Buffer | Cbor[] | Map<Cbor, Cbor>;

/** Decode one CBOR item from the start of buf; `end` is where it stopped. */
export function decodeCbor(buf: Buffer, start = 0): { value: Cbor; end: number } {
  let at = start;
  const need = (n: number) => { if (at + n > buf.length) throw new Error("CBOR: ran out of bytes"); };
  const uint = (info: number): number | bigint => {
    if (info < 24) return info;
    if (info === 24) { need(1); return buf[at++]; }
    if (info === 25) { need(2); const v = buf.readUInt16BE(at); at += 2; return v; }
    if (info === 26) { need(4); const v = buf.readUInt32BE(at); at += 4; return v; }
    if (info === 27) { need(8); const v = buf.readBigUInt64BE(at); at += 8; return v <= BigInt(Number.MAX_SAFE_INTEGER) ? Number(v) : v; }
    throw new Error("CBOR: indefinite lengths are not used here");
  };
  const item = (depth: number): Cbor => {
    if (depth > 16) throw new Error("CBOR: nested too deep");
    need(1);
    const b = buf[at++];
    const major = b >> 5, info = b & 31;
    switch (major) {
      case 0: return uint(info);
      case 1: { const n = uint(info); return typeof n === "bigint" ? BigInt(-1) - n : -1 - n; }
      case 2: { const n = Number(uint(info)); need(n); const v = buf.subarray(at, at + n); at += n; return Buffer.from(v); }
      case 3: { const n = Number(uint(info)); need(n); const v = buf.toString("utf8", at, at + n); at += n; return v; }
      case 4: { const n = Number(uint(info)); const a: Cbor[] = []; for (let i = 0; i < n; i++) a.push(item(depth + 1)); return a; }
      case 5: { const n = Number(uint(info)); const m = new Map<Cbor, Cbor>(); for (let i = 0; i < n; i++) { const k = item(depth + 1); m.set(k, item(depth + 1)); } return m; }
      case 6: uint(info); return item(depth + 1);   // a tag: its value
      case 7:
        if (info === 20) return false;
        if (info === 21) return true;
        if (info === 22) return null;
        if (info === 23) return undefined;
        if (info === 25) { need(2); const v = buf.readUInt16BE(at); at += 2; return v; }   // half floats: not used
        if (info === 26) { need(4); const v = buf.readFloatBE(at); at += 4; return v; }
        if (info === 27) { need(8); const v = buf.readDoubleBE(at); at += 8; return v; }
        throw new Error("CBOR: unknown simple value");
    }
    throw new Error("CBOR: unknown major type");
  };
  const value = item(0);
  return { value, end: at };
}

// ── COSE keys (RFC 9053) → JWK ───────────────────────────────────────────────

export type Alg = -7 | -8 | -257;
export const ALGS: Alg[] = [-7, -8, -257];

export function coseToJwk(cose: Map<Cbor, Cbor>): { jwk: crypto.JsonWebKey; alg: Alg } {
  const kty = cose.get(1), alg = cose.get(3) as number;
  const b = (k: number) => { const v = cose.get(k); if (!Buffer.isBuffer(v)) throw new Error(`COSE key: ${k} is missing`); return v.toString("base64url"); };
  if (kty === 2 && alg === -7 && cose.get(-1) === 1) return { jwk: { kty: "EC", crv: "P-256", x: b(-2), y: b(-3) }, alg: -7 };
  if (kty === 1 && alg === -8 && cose.get(-1) === 6) return { jwk: { kty: "OKP", crv: "Ed25519", x: b(-2) }, alg: -8 };
  if (kty === 3 && alg === -257) return { jwk: { kty: "RSA", n: b(-1), e: b(-2) }, alg: -257 };
  throw new Error("This passkey uses a kind of key this server does not check (ES256, EdDSA and RS256 are).");
}

// ── Authenticator data ───────────────────────────────────────────────────────

export interface AuthData {
  rpIdHash: Buffer;
  userPresent: boolean;
  userVerified: boolean;
  backedUp: boolean;
  signCount: number;
  credential?: { id: Buffer; cose: Map<Cbor, Cbor> };
}

export function parseAuthData(d: Buffer): AuthData {
  if (d.length < 37) throw new Error("The authenticator data is too short.");
  const flags = d[32];
  const out: AuthData = {
    rpIdHash: d.subarray(0, 32),
    userPresent: (flags & 0x01) !== 0,
    userVerified: (flags & 0x04) !== 0,
    backedUp: (flags & 0x10) !== 0,
    signCount: d.readUInt32BE(33),
  };
  if (flags & 0x40) {
    // attested credential data: aaguid (16), id length (2), id, COSE key
    let at = 37 + 16;
    const len = d.readUInt16BE(at); at += 2;
    const id = d.subarray(at, at + len); at += len;
    const { value } = decodeCbor(d, at);
    if (!(value instanceof Map)) throw new Error("The passkey's public key is not a COSE key.");
    out.credential = { id: Buffer.from(id), cose: value };
  }
  return out;
}

// ── Checks ───────────────────────────────────────────────────────────────────

export class WebAuthnError extends Error {}

interface Expect { challenge: string; origin: string; rpId: string; type: "webauthn.create" | "webauthn.get" }

function clientData(json64: string, e: Expect): Buffer {
  const raw = Buffer.from(json64, "base64url");
  let c: { type?: string; challenge?: string; origin?: string; crossOrigin?: boolean };
  try { c = JSON.parse(raw.toString("utf8")); } catch { throw new WebAuthnError("The browser's answer did not read."); }
  if (c.type !== e.type) throw new WebAuthnError("The browser answered a different question.");
  const a = Buffer.from(String(c.challenge ?? "")), b = Buffer.from(e.challenge);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) throw new WebAuthnError("That answer is for another request. Try again.");
  if (c.origin !== e.origin) throw new WebAuthnError(`The passkey answered for ${c.origin}, not ${e.origin}.`);
  if (c.crossOrigin) throw new WebAuthnError("A passkey asked for from inside another site is refused.");
  return raw;
}

function checkRp(auth: AuthData, rpId: string) {
  const want = crypto.createHash("sha256").update(rpId).digest();
  if (!crypto.timingSafeEqual(auth.rpIdHash, want)) throw new WebAuthnError(`The passkey is for another site than ${rpId}.`);
  if (!auth.userPresent) throw new WebAuthnError("The passkey did not say someone was there.");
}

export interface Registered { id: string; jwk: crypto.JsonWebKey; alg: Alg; signCount: number; backedUp: boolean; userVerified: boolean }

/** A new passkey, from navigator.credentials.create()'s response (base64url fields). */
export function verifyRegistration(r: { clientDataJSON: string; attestationObject: string }, e: Omit<Expect, "type">): Registered {
  clientData(r.clientDataJSON, { ...e, type: "webauthn.create" });
  const { value } = decodeCbor(Buffer.from(r.attestationObject, "base64url"));
  if (!(value instanceof Map)) throw new WebAuthnError("The passkey's attestation did not read.");
  const authData = value.get("authData");
  if (!Buffer.isBuffer(authData)) throw new WebAuthnError("The passkey sent no authenticator data.");
  const auth = parseAuthData(authData);
  checkRp(auth, e.rpId);
  if (!auth.credential) throw new WebAuthnError("The passkey sent no key.");
  const { jwk, alg } = coseToJwk(auth.credential.cose);
  // Refuse a key that cannot be loaded now rather than at the first sign-in.
  crypto.createPublicKey({ key: jwk, format: "jwk" });
  return { id: auth.credential.id.toString("base64url"), jwk, alg, signCount: auth.signCount, backedUp: auth.backedUp, userVerified: auth.userVerified };
}

/** A sign-in with a kept passkey, from navigator.credentials.get()'s response. Returns its new count. */
export function verifyAssertion(
  r: { clientDataJSON: string; authenticatorData: string; signature: string },
  key: { jwk: crypto.JsonWebKey; alg: Alg; signCount: number },
  e: Omit<Expect, "type">,
): { signCount: number; userVerified: boolean } {
  const cd = clientData(r.clientDataJSON, { ...e, type: "webauthn.get" });
  const authData = Buffer.from(r.authenticatorData, "base64url");
  const auth = parseAuthData(authData);
  checkRp(auth, e.rpId);
  const signed = Buffer.concat([authData, crypto.createHash("sha256").update(cd).digest()]);
  const pub = crypto.createPublicKey({ key: key.jwk, format: "jwk" });
  const sig = Buffer.from(r.signature, "base64url");
  const ok = key.alg === -8
    ? crypto.verify(null, signed, pub, sig)
    : key.alg === -7
      ? crypto.verify("sha256", signed, { key: pub, dsaEncoding: "der" }, sig)
      : crypto.verify("sha256", signed, { key: pub, padding: crypto.constants.RSA_PKCS1_PADDING }, sig);
  if (!ok) throw new WebAuthnError("The passkey's signature does not check out.");
  // A count that goes backwards means two copies of one key: refused. Synced passkeys say 0 always.
  if (auth.signCount !== 0 && key.signCount !== 0 && auth.signCount <= key.signCount) throw new WebAuthnError("This passkey's counter went backwards, so it may have been copied. Remove it and add it again.");
  return { signCount: auth.signCount, userVerified: auth.userVerified };
}

/** The relying party for a page: its host name. An IP address cannot be one (the browser refuses). */
export function rpFor(origin: string | undefined | null): { origin: string; rpId: string } | null {
  if (!origin) return null;
  let u: URL;
  try { u = new URL(origin); } catch { return null; }
  if (u.protocol !== "https:" && u.hostname !== "localhost") return null;   // a secure page, or this computer
  if (/^\d+\.\d+\.\d+\.\d+$/.test(u.hostname) || u.hostname.includes(":") || u.hostname.startsWith("[")) return null;
  return { origin: u.origin, rpId: u.hostname };
}
