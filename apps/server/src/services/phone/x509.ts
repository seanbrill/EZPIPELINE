/**
 * Certificates for phones on the Wi-Fi (2.1.0, design f186), made here with node:crypto.
 *
 * EZPipeline on this computer answers phones over HTTPS with a certificate from its own small
 * authority: one CA per instance (ECDSA P-256, ten years), trusted once on each phone, and a
 * server certificate it signs for this computer's names and addresses (397 days, made again
 * when they change or it nears its end). Phones only trust such a certificate when it has the
 * names in subjectAltName and serverAuth in extendedKeyUsage, and lasts at most 825 days.
 *
 * Node reads certificates (crypto.X509Certificate) but does not write them, and a library
 * for it would be the only one the server needs; X.509 is a fixed shape of DER, so it is
 * written out here. Checked by tests/phoneCerts.test.ts with Node's own TLS.
 */
import crypto from "crypto";
import net from "net";

/* ── DER ────────────────────────────────────────────────────────────────── */

function len(n: number): Buffer {
  if (n < 0x80) return Buffer.from([n]);
  if (n < 0x100) return Buffer.from([0x81, n]);
  if (n < 0x10000) return Buffer.from([0x82, n >> 8, n & 0xff]);
  throw new Error("DER: too long");
}
const tlv = (tag: number, ...parts: Buffer[]) => { const body = Buffer.concat(parts); return Buffer.concat([Buffer.from([tag]), len(body.length), body]); };
const seq = (...p: Buffer[]) => tlv(0x30, ...p);
const set = (...p: Buffer[]) => tlv(0x31, ...p);
const explicit = (n: number, ...p: Buffer[]) => tlv(0xa0 + n, ...p);
const bool = (v: boolean) => tlv(0x01, Buffer.from([v ? 0xff : 0x00]));
const octets = (b: Buffer) => tlv(0x04, b);
const utf8 = (s: string) => tlv(0x0c, Buffer.from(s, "utf8"));
/** A BIT STRING of whole bytes (a key, a signature). */
const bits = (b: Buffer) => tlv(0x03, Buffer.from([0]), b);

/** A non-negative INTEGER, in as few bytes as DER allows. */
function int(b: Buffer | number): Buffer {
  let v = typeof b === "number" ? Buffer.from([b]) : b;
  while (v.length > 1 && v[0] === 0 && !(v[1] & 0x80)) v = v.subarray(1);
  if (v[0] & 0x80) v = Buffer.concat([Buffer.from([0]), v]);
  return tlv(0x02, v);
}

function oid(dotted: string): Buffer {
  const p = dotted.split(".").map(Number);
  const out = [40 * p[0] + p[1]];
  for (const n of p.slice(2)) {
    const chunk = [n & 0x7f];
    for (let v = Math.floor(n / 128); v > 0; v = Math.floor(v / 128)) chunk.unshift((v & 0x7f) | 0x80);
    out.push(...chunk);
  }
  return tlv(0x06, Buffer.from(out));
}

/** UTCTime until 2049, GeneralizedTime from 2050 (RFC 5280 4.1.2.5). */
function time(d: Date): Buffer {
  const p = (n: number, w = 2) => String(n).padStart(w, "0");
  const rest = `${p(d.getUTCMonth() + 1)}${p(d.getUTCDate())}${p(d.getUTCHours())}${p(d.getUTCMinutes())}${p(d.getUTCSeconds())}Z`;
  const y = d.getUTCFullYear();
  return y < 2050 ? tlv(0x17, Buffer.from(p(y % 100) + rest)) : tlv(0x18, Buffer.from(p(y, 4) + rest));
}

/* ── X.509 ──────────────────────────────────────────────────────────────── */

const ECDSA_SHA256 = seq(oid("1.2.840.10045.4.3.2"));
const name = (cn: string, org = "EZPipeline") => seq(set(seq(oid("2.5.4.10"), utf8(org))), set(seq(oid("2.5.4.3"), utf8(cn))));
const ext = (id: string, critical: boolean, value: Buffer) => seq(oid(id), ...(critical ? [bool(true)] : []), octets(value));
/** keyUsage bits, first bit the most significant: digitalSignature 0, keyCertSign 5, cRLSign 6. */
function keyUsage(...bitsOn: number[]): Buffer {
  const byte = bitsOn.reduce((b, i) => b | (0x80 >> i), 0);
  let unused = 0;
  while (unused < 7 && !(byte & (1 << unused))) unused++;
  return tlv(0x03, Buffer.from([unused, byte]));
}

const spkiOf = (key: crypto.KeyObject) => key.export({ type: "spki", format: "der" }) as Buffer;
/** subjectKeyIdentifier: SHA-1 of the public key's bits (RFC 5280 4.2.1.2, method 1). P-256's point is the last 65 bytes. */
const keyId = (spki: Buffer) => crypto.createHash("sha1").update(spki.subarray(spki.length - 65)).digest();

function sign(tbs: Buffer, issuerKey: crypto.KeyObject): Buffer {
  return seq(tbs, ECDSA_SHA256, bits(crypto.sign("sha256", tbs, issuerKey)));
}
const serial = () => { const s = crypto.randomBytes(16); s[0] &= 0x7f; return int(s); };
const pem = (der: Buffer, label = "CERTIFICATE") => `-----BEGIN ${label}-----\n${der.toString("base64").match(/.{1,64}/g)!.join("\n")}\n-----END ${label}-----\n`;

export interface Authority { key: string; cert: string }
export interface Issued { key: string; cert: string; names: string[]; notAfter: string }

const DAY = 24 * 60 * 60 * 1000;

/** A new CA for this instance: its key and certificate, PEM. `label` names it on a phone's list of profiles. */
export function makeAuthority(label: string, now = new Date()): Authority {
  const { privateKey, publicKey } = crypto.generateKeyPairSync("ec", { namedCurve: "P-256" });
  const spki = spkiOf(publicKey);
  const subject = name(label);
  const tbs = seq(
    explicit(0, int(2)), serial(), ECDSA_SHA256, subject,
    seq(time(new Date(now.getTime() - DAY)), time(new Date(now.getTime() + 3650 * DAY))),
    subject, spki,
    explicit(3, seq(
      ext("2.5.29.19", true, seq(bool(true), int(0))),           // a CA, signing server certificates only
      ext("2.5.29.15", true, keyUsage(0, 5, 6)),
      ext("2.5.29.14", false, octets(keyId(spki))),
    )),
  );
  return { key: privateKey.export({ type: "pkcs8", format: "pem" }) as string, cert: pem(sign(tbs, privateKey)) };
}

/** A server certificate for these names and IP addresses, signed by the CA. */
export function issue(ca: Authority, names: string[], now = new Date()): Issued {
  const caKey = crypto.createPrivateKey(ca.key);
  const caCert = new crypto.X509Certificate(ca.cert);
  const caSpki = spkiOf(caCert.publicKey);
  const { privateKey, publicKey } = crypto.generateKeyPairSync("ec", { namedCurve: "P-256" });
  const spki = spkiOf(publicKey);
  const clean = [...new Set(names.map((n) => n.trim().toLowerCase()).filter(Boolean))];
  if (!clean.length) throw new Error("A certificate needs at least one name.");
  const alt = clean.map((n) => {
    if (net.isIPv4(n)) return tlv(0x87, Buffer.from(n.split(".").map(Number)));
    if (!/^[a-z0-9.-]+$/.test(n)) throw new Error(`Not a host name: ${n}`);
    return tlv(0x82, Buffer.from(n, "ascii"));
  });
  const notAfter = new Date(now.getTime() + 397 * DAY);
  const tbs = seq(
    explicit(0, int(2)), serial(), ECDSA_SHA256,
    caSubject(caCert),
    seq(time(new Date(now.getTime() - DAY)), time(notAfter)),
    name(clean[0]), spki,
    explicit(3, seq(
      ext("2.5.29.19", true, seq()),
      ext("2.5.29.15", true, keyUsage(0)),
      ext("2.5.29.37", false, seq(oid("1.3.6.1.5.5.7.3.1"))),     // serverAuth
      ext("2.5.29.17", false, seq(...alt)),
      ext("2.5.29.14", false, octets(keyId(spki))),
      ext("2.5.29.35", false, seq(tlv(0x80, keyId(caSpki)))),
    )),
  );
  return {
    key: privateKey.export({ type: "pkcs8", format: "pem" }) as string,
    cert: pem(sign(tbs, caKey)),
    names: clean,
    notAfter: notAfter.toISOString(),
  };
}

/** The CA's subject, byte for byte as it is in the CA's own certificate (the issuer must match it exactly). */
function caSubject(caCert: crypto.X509Certificate): Buffer {
  // Certificate → TBSCertificate → [version, serial, signature alg, issuer, validity, subject, …]
  const der = caCert.raw;
  const read = (buf: Buffer, at: number) => {
    let n = buf[at + 1], head = 2;
    if (n & 0x80) { const k = n & 0x7f; n = 0; for (let i = 0; i < k; i++) n = n * 256 + buf[at + 2 + i]; head = 2 + k; }
    return { start: at, body: at + head, end: at + head + n };
  };
  const tbs = read(der, read(der, 0).body);
  let at = tbs.body;
  for (let i = 0; i < 5; i++) at = read(der, at).end;   // version, serial, algorithm, issuer, validity
  const subject = read(der, at);
  return der.subarray(subject.start, subject.end);
}

/** The SHA-256 fingerprint people compare: AB:CD:… */
export function fingerprint(certPem: string): string {
  return new crypto.X509Certificate(certPem).fingerprint256;
}

/** The certificate as DER, for a phone to download. */
export function derOf(certPem: string): Buffer {
  return new crypto.X509Certificate(certPem).raw;
}
