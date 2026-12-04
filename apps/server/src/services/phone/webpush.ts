/**
 * Web Push (2.1.0, design f186): an alert to a phone, through Apple's, Google's or Mozilla's
 * push service, so EZPipeline does not have to be reachable from the phone when it alerts.
 *
 *   RFC 8291  the message is encrypted for that phone alone (aes128gcm, ECDH P-256): the push
 *             service carries it and cannot read it
 *   RFC 8292  VAPID: each request is signed with this instance's key (ES256), so the push
 *             service knows it comes from the server the phone subscribed to
 *
 * Both are small and fixed, so they are written here with node:crypto, as x509.ts is, and
 * checked against RFC 8291's own example in test/phone-push.test.ts.
 */
import crypto from "crypto";

const b64u = (b: Buffer) => b.toString("base64url");
const unb64u = (s: string) => Buffer.from(s, "base64url");
const hmac = (key: Buffer, data: Buffer) => crypto.createHmac("sha256", key).update(data).digest();

/** This instance's VAPID keys: the public one as phones are given it (raw point, base64url), the private one PEM. */
export interface VapidKeys { publicKey: string; privateKey: string }
export interface PushSubscriptionJSON { endpoint: string; keys: { p256dh: string; auth: string } }

export function makeVapidKeys(): VapidKeys {
  const { privateKey, publicKey } = crypto.generateKeyPairSync("ec", { namedCurve: "P-256" });
  const spki = publicKey.export({ type: "spki", format: "der" }) as Buffer;
  return { publicKey: b64u(spki.subarray(spki.length - 65)), privateKey: privateKey.export({ type: "pkcs8", format: "pem" }) as string };
}

/**
 * RFC 8291: the body of one push message for the phone whose keys these are. `asKey` and
 * `salt` are given only to reproduce the RFC's example; otherwise both are new each time.
 */
export function encrypt(payload: Buffer, uaPublic: Buffer, authSecret: Buffer, opts: { asKey?: crypto.ECDH; salt?: Buffer; rs?: number } = {}): Buffer {
  const ecdh = opts.asKey ?? (() => { const e = crypto.createECDH("prime256v1"); e.generateKeys(); return e; })();
  const asPublic = ecdh.getPublicKey();
  const shared = ecdh.computeSecret(uaPublic);
  const ikm = hmac(hmac(authSecret, shared), Buffer.concat([Buffer.from("WebPush: info\0"), uaPublic, asPublic, Buffer.from([1])]));
  const salt = opts.salt ?? crypto.randomBytes(16);
  const prk = hmac(salt, ikm);
  const cek = hmac(prk, Buffer.from("Content-Encoding: aes128gcm\0\x01")).subarray(0, 16);
  const nonce = hmac(prk, Buffer.from("Content-Encoding: nonce\0\x01")).subarray(0, 12);
  const rs = opts.rs ?? 4096;
  if (payload.length + 17 > rs) throw new Error(`A push message is at most ${rs - 17} bytes; this one is ${payload.length}.`);
  const cipher = crypto.createCipheriv("aes-128-gcm", cek, nonce);
  // One record, so it is the last: its padding delimiter is 2.
  const body = Buffer.concat([cipher.update(Buffer.concat([payload, Buffer.from([2])])), cipher.final(), cipher.getAuthTag()]);
  const head = Buffer.alloc(21);
  salt.copy(head, 0);
  head.writeUInt32BE(rs, 16);
  head[20] = asPublic.length;
  return Buffer.concat([head, asPublic, body]);
}

/** The phone's side of RFC 8291, for tests: the payload from a message body. */
export function decrypt(message: Buffer, ua: crypto.ECDH, authSecret: Buffer): Buffer {
  const salt = message.subarray(0, 16);
  const idlen = message[20];
  const asPublic = message.subarray(21, 21 + idlen);
  const ikm = hmac(hmac(authSecret, ua.computeSecret(asPublic)), Buffer.concat([Buffer.from("WebPush: info\0"), ua.getPublicKey(), asPublic, Buffer.from([1])]));
  const prk = hmac(salt, ikm);
  const cek = hmac(prk, Buffer.from("Content-Encoding: aes128gcm\0\x01")).subarray(0, 16);
  const nonce = hmac(prk, Buffer.from("Content-Encoding: nonce\0\x01")).subarray(0, 12);
  const body = message.subarray(21 + idlen);
  const d = crypto.createDecipheriv("aes-128-gcm", cek, nonce);
  d.setAuthTag(body.subarray(body.length - 16));
  const plain = Buffer.concat([d.update(body.subarray(0, body.length - 16)), d.final()]);
  let end = plain.length - 1;
  while (end >= 0 && plain[end] === 0) end--;
  if (plain[end] !== 2) throw new Error("not a last record");
  return plain.subarray(0, end);
}

/** RFC 8292: the Authorization header for a request to this endpoint, valid 12 hours. */
export function vapidAuthorization(endpoint: string, keys: VapidKeys, subject: string, now = Date.now()): string {
  const enc = (o: object) => b64u(Buffer.from(JSON.stringify(o)));
  const unsigned = `${enc({ typ: "JWT", alg: "ES256" })}.${enc({ aud: new URL(endpoint).origin, exp: Math.floor(now / 1000) + 12 * 3600, sub: subject })}`;
  const sig = crypto.sign("sha256", Buffer.from(unsigned), { key: crypto.createPrivateKey(keys.privateKey), dsaEncoding: "ieee-p1363" });
  return `vapid t=${unsigned}.${b64u(sig)}, k=${keys.publicKey}`;
}

/**
 * Push services this server will send to. A subscription names the URL the server then
 * POSTs to; anything else (an address inside the network, say) is refused when it is saved.
 */
const SERVICES = [/\.push\.apple\.com$/, /^fcm\.googleapis\.com$/, /\.googleapis\.com$/, /\.mozilla\.com$/, /\.mozaws\.net$/, /\.notify\.windows\.com$/];
export function validSubscription(v: unknown): PushSubscriptionJSON | null {
  const s = v as PushSubscriptionJSON | null;
  if (!s || typeof s.endpoint !== "string" || !s.keys || typeof s.keys.p256dh !== "string" || typeof s.keys.auth !== "string") return null;
  let u: URL;
  try { u = new URL(s.endpoint); } catch { return null; }
  if (u.protocol !== "https:" || !SERVICES.some((r) => r.test(u.hostname))) return null;
  const p = unb64u(s.keys.p256dh), a = unb64u(s.keys.auth);
  if (p.length !== 65 || p[0] !== 4 || a.length < 16) return null;
  return { endpoint: s.endpoint, keys: { p256dh: s.keys.p256dh, auth: s.keys.auth } };
}

export interface PushResult { ok: boolean; status: number; gone: boolean; detail?: string }

/** Send one message. gone: the phone unsubscribed (404/410), so its subscription should be forgotten. */
export async function sendPush(sub: PushSubscriptionJSON, data: unknown, keys: VapidKeys, opts: {
  subject: string; ttl?: number; urgency?: "very-low" | "low" | "normal" | "high"; topic?: string; fetch?: typeof fetch;
}): Promise<PushResult> {
  const body = encrypt(Buffer.from(JSON.stringify(data)), unb64u(sub.keys.p256dh), unb64u(sub.keys.auth));
  const f = opts.fetch ?? fetch;
  try {
    const r = await f(sub.endpoint, {
      method: "POST",
      headers: {
        "content-encoding": "aes128gcm",
        "content-type": "application/octet-stream",
        ttl: String(opts.ttl ?? 24 * 3600),
        urgency: opts.urgency ?? "normal",
        ...(opts.topic ? { topic: opts.topic } : {}),
        authorization: vapidAuthorization(sub.endpoint, keys, opts.subject),
      },
      body: new Uint8Array(body),
      signal: AbortSignal.timeout(15_000),
    });
    const ok = r.status >= 200 && r.status < 300;
    return { ok, status: r.status, gone: r.status === 404 || r.status === 410, detail: ok ? undefined : (await r.text().catch(() => "")).slice(0, 300) };
  } catch (e) {
    return { ok: false, status: 0, gone: false, detail: e instanceof Error ? e.message : String(e) };
  }
}
