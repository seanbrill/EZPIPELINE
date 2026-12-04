// Web Push (2.1.0, f186): RFC 8291's own example, byte for byte; a phone can read what is sent
// and nobody else can; VAPID's signature checks with the public key phones are given; and a
// subscription can only name a real push service.
import { test } from "node:test";
import assert from "node:assert/strict";
import crypto from "crypto";
import { decrypt, encrypt, makeVapidKeys, sendPush, validSubscription, vapidAuthorization } from "../src/services/phone/webpush.js";

const u = (s: string) => Buffer.from(s, "base64url");

test("RFC 8291, section 5: the same message, byte for byte", () => {
  const as = crypto.createECDH("prime256v1");
  as.setPrivateKey(u("yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw"));
  assert.equal(as.getPublicKey().toString("base64url"), "BP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A8");
  const ua = crypto.createECDH("prime256v1");
  ua.setPrivateKey(u("q1dXpw3UpT5VOmu_cf_v6ih07Aems3njxI-JWgLcM94"));
  assert.equal(ua.getPublicKey().toString("base64url"), "BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4");
  const out = encrypt(Buffer.from("When I grow up, I want to be a watermelon"), ua.getPublicKey(), u("BTBZMqHH6r4Tts7J_aSIgg"), { asKey: as, salt: u("DGv6ra1nlYgDCS1FRnbzlw"), rs: 4096 });
  assert.equal(out.toString("base64url"),
    "DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPTpK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN");
});

test("the phone reads it; another key, or a changed byte, does not", () => {
  const ua = crypto.createECDH("prime256v1"); ua.generateKeys();
  const auth = crypto.randomBytes(16);
  const msg = encrypt(Buffer.from(JSON.stringify({ title: "FileFreak deploy #155 is waiting for you" })), ua.getPublicKey(), auth);
  assert.equal(JSON.parse(decrypt(msg, ua, auth).toString()).title, "FileFreak deploy #155 is waiting for you");
  const other = crypto.createECDH("prime256v1"); other.generateKeys();
  assert.throws(() => decrypt(msg, other, auth));
  assert.throws(() => decrypt(msg, ua, crypto.randomBytes(16)));
  const bent = Buffer.from(msg); bent[bent.length - 20] ^= 1;
  assert.throws(() => decrypt(bent, ua, auth));
  // Two messages with the same text do not look alike.
  assert.notDeepEqual(encrypt(Buffer.from("x"), ua.getPublicKey(), auth), encrypt(Buffer.from("x"), ua.getPublicKey(), auth));
  assert.throws(() => encrypt(Buffer.alloc(5000), ua.getPublicKey(), auth), /at most/);
});

test("VAPID: an ES256 token for the push service's origin, checked with the public key phones get", () => {
  const keys = makeVapidKeys();
  const h = vapidAuthorization("https://web.push.apple.com/QGm3...abc", keys, "https://ezpipeline.filefreak.page", Date.UTC(2026, 11, 4));
  const m = /^vapid t=([^.]+)\.([^.]+)\.([^,]+), k=(.+)$/.exec(h);
  assert.ok(m, h);
  assert.deepEqual(JSON.parse(u(m[1]).toString()), { typ: "JWT", alg: "ES256" });
  const claims = JSON.parse(u(m[2]).toString());
  assert.equal(claims.aud, "https://web.push.apple.com");
  assert.equal(claims.sub, "https://ezpipeline.filefreak.page");
  assert.equal(claims.exp, Date.UTC(2026, 11, 4) / 1000 + 12 * 3600);
  assert.equal(m[4], keys.publicKey);
  // The public key as a phone is given it (a raw P-256 point) verifies the signature.
  const jwk = { kty: "EC", crv: "P-256", x: u(keys.publicKey).subarray(1, 33).toString("base64url"), y: u(keys.publicKey).subarray(33).toString("base64url") };
  const pub = crypto.createPublicKey({ key: jwk, format: "jwk" });
  assert.ok(crypto.verify("sha256", Buffer.from(`${m[1]}.${m[2]}`), { key: pub, dsaEncoding: "ieee-p1363" }, u(m[3])));
  assert.equal(u(m[3]).length, 64);
});

test("a subscription names a push service, over HTTPS, with real keys", () => {
  const ua = crypto.createECDH("prime256v1"); ua.generateKeys();
  const keys = { p256dh: ua.getPublicKey().toString("base64url"), auth: crypto.randomBytes(16).toString("base64url") };
  for (const ok of ["https://web.push.apple.com/abc", "https://fcm.googleapis.com/fcm/send/abc", "https://updates.push.services.mozilla.com/wpush/v2/abc", "https://wns2-par02p.notify.windows.com/w/?token=x"]) {
    assert.ok(validSubscription({ endpoint: ok, keys }), ok);
  }
  for (const bad of ["http://web.push.apple.com/abc", "https://192.168.1.1/admin", "https://evil.example/push.apple.com", "https://push.apple.com.evil.example/x", "not a url"]) {
    assert.equal(validSubscription({ endpoint: bad, keys }), null, bad);
  }
  assert.equal(validSubscription({ endpoint: "https://web.push.apple.com/abc", keys: { p256dh: "AAAA", auth: keys.auth } }), null);
  assert.equal(validSubscription(null), null);
});

test("sending: the request a push service expects; 410 says the phone is gone", async () => {
  const ua = crypto.createECDH("prime256v1"); ua.generateKeys();
  const auth = crypto.randomBytes(16);
  const sub = { endpoint: "https://web.push.apple.com/abc", keys: { p256dh: ua.getPublicKey().toString("base64url"), auth: auth.toString("base64url") } };
  let seen: { url: string; init: RequestInit } | null = null;
  const fake = (async (url: string, init: RequestInit) => { seen = { url, init }; return new Response(null, { status: 201 }); }) as unknown as typeof fetch;
  const r = await sendPush(sub, { title: "hi" }, makeVapidKeys(), { subject: "https://ezpipeline.filefreak.page", urgency: "high", fetch: fake });
  assert.deepEqual(r, { ok: true, status: 201, gone: false, detail: undefined });
  const h = seen!.init.headers as Record<string, string>;
  assert.equal(h["content-encoding"], "aes128gcm");
  assert.equal(h.urgency, "high");
  assert.match(h.authorization, /^vapid t=/);
  assert.equal(JSON.parse(decrypt(Buffer.from(seen!.init.body as Uint8Array), ua, auth).toString()).title, "hi");
  const gone = await sendPush(sub, {}, makeVapidKeys(), { subject: "x", fetch: (async () => new Response("expired", { status: 410 })) as unknown as typeof fetch });
  assert.equal(gone.gone, true);
  assert.equal(gone.detail, "expired");
});
