// Phones on the Wi-Fi (2.1.0, f186): the CA and server certificates made by hand in DER are
// ones a real TLS client accepts for the names they carry, and refuses for any other.
import { test } from "node:test";
import assert from "node:assert/strict";
import crypto from "crypto";
import https from "https";
import type { AddressInfo } from "net";
import { derOf, fingerprint, issue, makeAuthority } from "../src/services/phone/x509.js";

const ca = makeAuthority("EZPipeline test CA");
const leaf = issue(ca, ["my-mac.local", "192.168.1.23", "127.0.0.1", "My-Mac.local"]);

test("the CA is a CA, valid for ten years, and signs itself", () => {
  const c = new crypto.X509Certificate(ca.cert);
  assert.equal(c.ca, true);
  assert.match(c.subject, /CN=EZPipeline test CA/);
  assert.equal(c.subject, c.issuer);
  assert.ok(c.verify(c.publicKey));
  const years = (Date.parse(c.validTo) - Date.now()) / (365 * 24 * 3600e3);
  assert.ok(years > 9.9 && years < 10.1, `${years}`);
});

test("the server certificate: signed by the CA, its names in subjectAltName, at most 397 days", () => {
  const c = new crypto.X509Certificate(leaf.cert);
  const caCert = new crypto.X509Certificate(ca.cert);
  assert.equal(c.ca, false);
  assert.ok(c.verify(caCert.publicKey));
  assert.ok(c.checkIssued(caCert));
  assert.equal(c.issuer, caCert.subject);
  assert.deepEqual(leaf.names, ["my-mac.local", "192.168.1.23", "127.0.0.1"]);
  assert.equal(c.subjectAltName, "DNS:my-mac.local, IP Address:192.168.1.23, IP Address:127.0.0.1");
  assert.deepEqual(c.keyUsage, ["1.3.6.1.5.5.7.3.1"]);
  assert.equal(c.checkHost("my-mac.local"), "my-mac.local");
  assert.equal(c.checkIP("192.168.1.23"), "192.168.1.23");
  assert.equal(c.checkHost("other.local"), undefined);
  const days = (Date.parse(c.validTo) - Date.now()) / (24 * 3600e3);
  assert.ok(days > 396 && days <= 397, `${days}`);
  assert.match(fingerprint(ca.cert), /^([0-9A-F]{2}:){31}[0-9A-F]{2}$/);
  assert.equal(derOf(ca.cert).toString("base64"), ca.cert.replace(/-----[^-]+-----|\s/g, ""));
});

test("refuses what is not a host name or an address", () => {
  assert.throws(() => issue(ca, []), /at least one name/);
  assert.throws(() => issue(ca, ["bad name"]), /Not a host name/);
});

async function handshake(opts: { servername?: string; ca?: string; host?: string }) {
  const server = https.createServer({ key: leaf.key, cert: leaf.cert }, (_req, res) => res.end("ok"));
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const { port } = server.address() as AddressInfo;
  try {
    return await new Promise<string>((resolve, reject) => {
      const req = https.request({ host: "127.0.0.1", port, path: "/", ca: opts.ca, servername: opts.servername, headers: { host: opts.host ?? "127.0.0.1" }, agent: false }, (res) => {
        let body = ""; res.on("data", (d) => (body += d)); res.on("end", () => resolve(body));
      });
      req.on("error", reject);
      req.end();
    });
  } finally { server.close(); }
}

test("a TLS client that trusts the CA connects, by address and by name", async () => {
  assert.equal(await handshake({ ca: ca.cert }), "ok");
  // By name: the address is checked against the name the client asked for.
  const byName = await new Promise<string>((resolve, reject) => {
    const server = https.createServer({ key: leaf.key, cert: leaf.cert }, (_req, res) => res.end("named"));
    server.listen(0, "127.0.0.1", () => {
      const { port } = server.address() as AddressInfo;
      const req = https.request({ host: "127.0.0.1", port, ca: ca.cert, servername: "my-mac.local", agent: false,
        checkServerIdentity: (_h, cert) => (cert.subjectaltname?.includes("DNS:my-mac.local") ? undefined : new Error("wrong name")) }, (res) => {
        let b = ""; res.on("data", (d) => (b += d)); res.on("end", () => { server.close(); resolve(b); });
      });
      req.on("error", (e) => { server.close(); reject(e); });
      req.end();
    });
  });
  assert.equal(byName, "named");
});

test("a client that does not trust the CA, or asks for another name, is refused", async () => {
  await assert.rejects(handshake({}), /self[- ]signed|unable to (get|verify)|certificate/i);
  const other = makeAuthority("Someone else");
  await assert.rejects(handshake({ ca: other.cert }), /unable to (get|verify)|certificate/i);
  await assert.rejects(new Promise((resolve, reject) => {
    const server = https.createServer({ key: leaf.key, cert: leaf.cert }, (_q, r) => r.end("x"));
    server.listen(0, "127.0.0.1", () => {
      const { port } = server.address() as AddressInfo;
      const req = https.request({ host: "127.0.0.1", port, ca: ca.cert, servername: "other.local", agent: false }, resolve);
      req.on("error", (e) => { server.close(); reject(e); });
      req.end();
    });
  }), /altnames|does not match|Hostname/i);
});
