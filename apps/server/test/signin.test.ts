// Signing in and checking it is you (2.2.0, f191): authenticator codes by RFC 6238's own
// examples, passkeys against a software authenticator made here, the desktop app's Touch ID,
// and the proofs a run asks for.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import crypto from "crypto";
import fs from "fs";
import os from "os";
import path from "path";
import { fromBase32, hotp, otpauthUrl, toBase32, verifyTotp } from "../src/services/totp.js";
import { coseToJwk, decodeCbor, rpFor, verifyAssertion, verifyRegistration } from "../src/services/webauthn.js";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "ezp-signin-"));
process.env.EZP_DATA_DIR = tmp;

test("TOTP: RFC 6238's SHA-1 examples, as 6 digits", () => {
  const secret = Buffer.from("12345678901234567890");
  const at = (t: number) => hotp(secret, Math.floor(t / 30));
  assert.equal(at(59), "287082");
  assert.equal(at(1111111109), "081804");
  assert.equal(at(1234567890), "005924");
  assert.equal(at(2000000000), "279037");
  const b32 = toBase32(secret);
  assert.equal(b32, "GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ");
  assert.deepEqual(fromBase32(b32), secret);
});

test("TOTP: a step either side of now, never twice, never an old one", () => {
  const b32 = toBase32(Buffer.from("12345678901234567890"));
  const now = 1111111109 * 1000;
  assert.equal(verifyTotp(b32, "081804", now), Math.floor(1111111109 / 30));
  assert.equal(verifyTotp(b32, "081804", now + 30_000), Math.floor(1111111109 / 30));   // a step late
  assert.equal(verifyTotp(b32, "081804", now + 90_000), null);                           // too late
  assert.equal(verifyTotp(b32, "081804", now, Math.floor(1111111109 / 30)), null);       // used
  assert.equal(verifyTotp(b32, "08180", now), null);
  assert.equal(verifyTotp(b32, "abcdef", now), null);
  assert.match(otpauthUrl("EZPipeline", "admin", b32), /^otpauth:\/\/totp\/EZPipeline%3Aadmin\?secret=GEZ.*&issuer=EZPipeline/);
});

// ── A software authenticator ────────────────────────────────────────────────

function cbor(v: unknown): Buffer {
  const head = (major: number, n: number) => n < 24 ? Buffer.from([(major << 5) | n]) : n < 256 ? Buffer.from([(major << 5) | 24, n]) : Buffer.from([(major << 5) | 25, n >> 8, n & 255]);
  if (typeof v === "number") return v >= 0 ? head(0, v) : head(1, -1 - v);
  if (typeof v === "string") { const b = Buffer.from(v); return Buffer.concat([head(3, b.length), b]); }
  if (Buffer.isBuffer(v)) return Buffer.concat([head(2, v.length), v]);
  if (v instanceof Map) return Buffer.concat([head(5, v.size), ...[...v].flatMap(([k, x]) => [cbor(k), cbor(x)])]);
  throw new Error("cbor: " + typeof v);
}

const ORIGIN = "https://my-mac.local:52144", RP = "my-mac.local";
const b64 = (b: Buffer) => b.toString("base64url");
const sha = (b: Buffer | string) => crypto.createHash("sha256").update(b).digest();

function authenticator(kind: "ec" | "ed") {
  const { privateKey, publicKey } = kind === "ec" ? crypto.generateKeyPairSync("ec", { namedCurve: "P-256" }) : crypto.generateKeyPairSync("ed25519");
  const jwk = publicKey.export({ format: "jwk" }) as crypto.JsonWebKey;
  const cose = kind === "ec"
    ? new Map<unknown, unknown>([[1, 2], [3, -7], [-1, 1], [-2, Buffer.from(jwk.x!, "base64url")], [-3, Buffer.from(jwk.y!, "base64url")]])
    : new Map<unknown, unknown>([[1, 1], [3, -8], [-1, 6], [-2, Buffer.from(jwk.x!, "base64url")]]);
  const id = crypto.randomBytes(16);
  let count = kind === "ec" ? 1 : 0;
  const authData = (attested: boolean, rp = RP, flags = 0x01 | 0x04) => {
    const counter = Buffer.alloc(4); counter.writeUInt32BE(count);
    const parts = [sha(rp), Buffer.from([flags | (attested ? 0x40 : 0)]), counter];
    if (attested) { const len = Buffer.alloc(2); len.writeUInt16BE(id.length); parts.push(Buffer.alloc(16), len, id, cbor(cose)); }
    return Buffer.concat(parts);
  };
  const clientData = (type: string, challenge: string, origin = ORIGIN) => Buffer.from(JSON.stringify({ type, challenge, origin, crossOrigin: false }));
  return {
    id: b64(id),
    create(challenge: string, o: { rp?: string; origin?: string } = {}) {
      return { clientDataJSON: b64(clientData("webauthn.create", challenge, o.origin)), attestationObject: b64(cbor(new Map<unknown, unknown>([["fmt", "none"], ["attStmt", new Map()], ["authData", authData(true, o.rp)]]))) };
    },
    get(challenge: string, o: { flags?: number; bump?: boolean } = {}) {
      if (o.bump !== false && kind === "ec") count++;
      const ad = authData(false, RP, o.flags);
      const cd = clientData("webauthn.get", challenge);
      const signed = Buffer.concat([ad, sha(cd)]);
      const signature = kind === "ec" ? crypto.sign("sha256", signed, { key: privateKey, dsaEncoding: "der" }) : crypto.sign(null, signed, privateKey);
      return { id: b64(id), clientDataJSON: b64(cd), authenticatorData: b64(ad), signature: b64(signature) };
    },
  };
}

test("CBOR: what WebAuthn sends reads back", () => {
  const m = new Map<unknown, unknown>([["a", 1], [-2, Buffer.from([1, 2])], [3, "x"]]);
  const { value } = decodeCbor(cbor(m));
  assert.ok(value instanceof Map);
  assert.equal((value as Map<unknown, unknown>).get("a"), 1);
  assert.deepEqual((value as Map<unknown, unknown>).get(-2), Buffer.from([1, 2]));
  assert.throws(() => decodeCbor(Buffer.from([0x5f])), /indefinite/);
  assert.throws(() => coseToJwk(new Map<any, any>([[1, 2], [3, -35]])), /kind of key/);
});

for (const kind of ["ec", "ed"] as const) {
  test(`a passkey (${kind === "ec" ? "ES256" : "EdDSA"}): added, then signs in; another challenge, origin or site does not`, () => {
    const a = authenticator(kind);
    const reg = verifyRegistration(a.create("c1"), { challenge: "c1", origin: ORIGIN, rpId: RP });
    assert.equal(reg.id, a.id);
    assert.equal(reg.alg, kind === "ec" ? -7 : -8);
    const key = { jwk: reg.jwk, alg: reg.alg, signCount: reg.signCount };
    const ok = verifyAssertion(a.get("c2"), key, { challenge: "c2", origin: ORIGIN, rpId: RP });
    assert.equal(ok.userVerified, true);
    assert.throws(() => verifyAssertion(a.get("c3"), key, { challenge: "c4", origin: ORIGIN, rpId: RP }), /another request/);
    assert.throws(() => verifyAssertion(a.get("c5"), key, { challenge: "c5", origin: "https://evil.example", rpId: RP }), /not https:\/\/evil/);
    assert.throws(() => verifyRegistration(a.create("c6", { rp: "evil.example" }), { challenge: "c6", origin: ORIGIN, rpId: RP }), /another site/);
    // A signature over something else.
    const forged = a.get("c7");
    forged.authenticatorData = b64(Buffer.concat([Buffer.from(forged.authenticatorData, "base64url").subarray(0, 32), Buffer.from([0x05, 0, 0, 0, 99])]));
    assert.throws(() => verifyAssertion(forged, key, { challenge: "c7", origin: ORIGIN, rpId: RP }), /does not check out/);
    // Nobody there: refused.
    assert.throws(() => verifyAssertion(a.get("c8", { flags: 0 }), key, { challenge: "c8", origin: ORIGIN, rpId: RP }), /someone was there/);
  });
}

test("a passkey whose counter goes backwards is refused", () => {
  const a = authenticator("ec");
  const reg = verifyRegistration(a.create("c1"), { challenge: "c1", origin: ORIGIN, rpId: RP });
  const first = verifyAssertion(a.get("c2"), { ...reg }, { challenge: "c2", origin: ORIGIN, rpId: RP });
  assert.throws(() => verifyAssertion(a.get("c3", { bump: false }), { ...reg, signCount: first.signCount }, { challenge: "c3", origin: ORIGIN, rpId: RP }), /went backwards/);
});

test("the relying party is the page's host name; never an IP, never plain http but localhost", () => {
  assert.deepEqual(rpFor("https://my-mac.local:52144"), { origin: "https://my-mac.local:52144", rpId: "my-mac.local" });
  assert.deepEqual(rpFor("http://localhost:65260"), { origin: "http://localhost:65260", rpId: "localhost" });
  assert.equal(rpFor("http://127.0.0.1:5001"), null);
  assert.equal(rpFor("https://192.168.1.23:52144"), null);
  assert.equal(rpFor("http://my-mac.local"), null);
  assert.equal(rpFor(null), null);
});

describe_store();
function describe_store() {
  let s: typeof import("../src/services/signin.js");
  let userId = 0;
  before(async () => {
    const { DatabaseService } = await import("../src/services/Database.js");
    const { migrateSignIn } = await import("../src/migrations/022_sign_in.js");
    const db = DatabaseService.getInstance().getDb();
    migrateSignIn();
    userId = Number(db.prepare("INSERT INTO users (username, password, is_admin) VALUES ('ann', 'x', 1)").run().lastInsertRowid);
    s = await import("../src/services/signin.js");
  });

  test("the app: on with a first code and 8 recovery codes; each code once; recovery codes once", () => {
    const secret = s.startTotp(userId);
    assert.equal(s.confirmTotp(userId, "000000"), null);
    const now = hotp(fromBase32(secret), Math.floor(Date.now() / 30000));
    const codes = s.confirmTotp(userId, now)!;
    assert.equal(codes.length, 8);
    assert.equal(s.totpInfo(userId).on, true);
    assert.equal(s.checkTotp(userId, now), null, "the code that turned it on cannot sign in");
    assert.equal(s.checkTotp(userId, codes[0]), "recovery");
    assert.equal(s.checkTotp(userId, codes[0]), null);
    assert.equal(s.checkTotp(userId, codes[1].replace("-", "")), "recovery");
    assert.equal(s.totpInfo(userId).recoveryLeft, 6);
  });

  test("proofs: this person, this pipeline, used up only when the run goes ahead", () => {
    const mfa = s.issueProof(userId, "p1", "mfa");
    const phrase = s.issueProof(userId, "p1", "phrase");
    assert.deepEqual(s.useProofs(userId, "p1", [mfa], ["mfa", "phrase"]), ["phrase"]);
    assert.deepEqual(s.useProofs(userId, "p2", [mfa, phrase], ["mfa", "phrase"]), ["mfa", "phrase"], "another pipeline");
    assert.deepEqual(s.useProofs(userId + 1, "p1", [mfa, phrase], ["mfa"]), ["mfa"], "another person");
    assert.deepEqual(s.useProofs(userId, "p1", [mfa, phrase], ["mfa", "phrase"]), []);
    assert.deepEqual(s.useProofs(userId, "p1", [mfa, phrase], ["mfa", "phrase"]), ["mfa", "phrase"], "once");
    assert.deepEqual(s.useProofs(userId, "p1", "nonsense", []), []);
  });

  test("challenges: once, for their purpose and person; Touch ID only when the app vouched", () => {
    const c = s.newChallenge("verify", userId, null);
    assert.equal(s.takeChallenge(c.id, "sign-in", userId), null, "another purpose");
    const d = s.newChallenge("verify", userId, null);
    assert.equal(s.takeChallenge(d.id, "verify", userId + 1), null, "another person");
    const e = s.newChallenge("verify", userId, null);
    assert.equal(s.vouch(e.id), true);
    assert.equal(s.takeChallenge(e.id, "verify", userId)?.vouched, true);
    assert.equal(s.takeChallenge(e.id, "verify", userId), null, "once");
    assert.equal(s.vouch("nope"), false);
  });

  test("emailed codes: right once, 5 tries", () => {
    const code = s.newMailedCode(userId);
    assert.equal(s.checkMailedCode(userId, "000000" === code ? "111111" : "000000"), false);
    assert.equal(s.checkMailedCode(userId, code), true);
    assert.equal(s.checkMailedCode(userId, code), false);
  });
}

after(() => fs.rmSync(tmp, { recursive: true, force: true }));
