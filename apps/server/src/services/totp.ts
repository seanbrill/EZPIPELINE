/**
 * Authenticator app codes (2.2.0, design f191 A2): RFC 6238 TOTP, the kind every authenticator
 * app reads from a QR code: HMAC-SHA1, 6 digits, a new code every 30 seconds.
 *
 * A code is accepted one step either side of now (a phone's clock a little off), and never twice:
 * the step it matched is remembered, and that step or an earlier one is refused after.
 */
import crypto from "crypto";

const B32 = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
export const STEP_SECONDS = 30;

export function toBase32(buf: Buffer): string {
  let bits = 0, value = 0, out = "";
  for (const byte of buf) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) { out += B32[(value >>> (bits - 5)) & 31]; bits -= 5; }
  }
  if (bits > 0) out += B32[(value << (5 - bits)) & 31];
  return out;
}

export function fromBase32(s: string): Buffer {
  const clean = s.toUpperCase().replace(/[\s=-]/g, "");
  let bits = 0, value = 0;
  const out: number[] = [];
  for (const ch of clean) {
    const i = B32.indexOf(ch);
    if (i < 0) throw new Error("not base32");
    value = (value << 5) | i;
    bits += 5;
    if (bits >= 8) { out.push((value >>> (bits - 8)) & 255); bits -= 8; }
  }
  return Buffer.from(out);
}

/** A new secret: 20 random bytes, as base32 (what an app's "enter a key" field takes). */
export const newSecret = () => toBase32(crypto.randomBytes(20));

/** RFC 4226 HOTP: the code for one counter value. */
export function hotp(secret: Buffer, counter: number, digits = 6): string {
  const msg = Buffer.alloc(8);
  msg.writeBigUInt64BE(BigInt(counter));
  const h = crypto.createHmac("sha1", secret).update(msg).digest();
  const off = h[h.length - 1] & 15;
  const n = ((h[off] & 0x7f) << 24) | (h[off + 1] << 16) | (h[off + 2] << 8) | h[off + 3];
  return String(n % 10 ** digits).padStart(digits, "0");
}

export const stepAt = (ms: number) => Math.floor(ms / 1000 / STEP_SECONDS);

/**
 * The step a code matched, or null: wrong, too old, or already used (`after` is the last step
 * used). Compared in constant time.
 */
export function verifyTotp(secretB32: string, code: unknown, now = Date.now(), after = -1): number | null {
  const typed = String(code ?? "").replace(/\s/g, "");
  if (!/^\d{6}$/.test(typed)) return null;
  const secret = fromBase32(secretB32);
  const at = stepAt(now);
  for (const step of [at, at - 1, at + 1]) {
    if (step <= after) continue;
    const want = hotp(secret, step);
    if (crypto.timingSafeEqual(Buffer.from(want), Buffer.from(typed))) return step;
  }
  return null;
}

/** What the QR code says: otpauth://totp/EZPipeline:admin?secret=…&issuer=EZPipeline */
export function otpauthUrl(issuer: string, account: string, secret: string): string {
  const label = encodeURIComponent(`${issuer}:${account}`);
  return `otpauth://totp/${label}?secret=${secret}&issuer=${encodeURIComponent(issuer)}&algorithm=SHA1&digits=6&period=${STEP_SECONDS}`;
}
