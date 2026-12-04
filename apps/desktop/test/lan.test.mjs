// Phones on the Wi-Fi (electron/lan.mjs): one port that answers HTTPS for EZPipeline and plain
// HTTP for the trust page, against a scratch server standing in for EZPipeline's. The
// certificates come from the server's own code (apps/server/src/services/phone/x509.ts), which
// Node runs as it is (its TypeScript is types only).
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer, request as httpRequest } from "node:http";
import { request as httpsRequest } from "node:https";
import { createServer as createNet } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, test } from "node:test";
import { connect as tlsConnect } from "node:tls";
import { X509Certificate } from "node:crypto";
import { createLan, forwardHeaders, lanAddresses, lanKey, renderTrust } from "../electron/lan.mjs";
import { issue, makeAuthority } from "../../server/src/services/phone/x509.ts";

const TOKEN = "t".repeat(64);

test("lanAddresses: private IPv4 on Wi-Fi or Ethernet first; no VMs, VPNs, links or loopback", () => {
  const got = lanAddresses({
    lo0: [{ address: "127.0.0.1", family: "IPv4", internal: true }],
    utun3: [{ address: "100.101.1.2", family: "IPv4", internal: false }],
    bridge100: [{ address: "192.168.64.1", family: "IPv4", internal: false }],
    en5: [{ address: "10.0.0.7", family: "IPv4", internal: false }],
    en0: [{ address: "192.168.1.23", family: "IPv4", internal: false }, { address: "fe80::1", family: "IPv6", internal: false }],
    en9: [{ address: "169.254.3.3", family: "IPv4", internal: false }],
    docker0: [{ address: "172.17.0.1", family: "IPv4", internal: false }],
  });
  assert.deepEqual(got, ["192.168.1.23", "10.0.0.7"]);
});

test("forwardHeaders: nothing a phone sends can claim to be the app", () => {
  const h = forwardHeaders({ host: "my-mac.local:52144", "X-EZP-Desktop-Token": "x", "x-ezp-lan-key": "forged", "x-ezp-lan-ip": "1.2.3.4", "x-forwarded-for": "9.9.9.9", authorization: "Bearer a" }, "192.168.1.40", "k");
  assert.equal(h["x-ezp-desktop-token"], undefined);
  assert.equal(h["X-EZP-Desktop-Token"], undefined);
  assert.equal(h["x-forwarded-for"], undefined);
  assert.equal(h["x-ezp-lan-key"], "k");
  assert.equal(h["x-ezp-lan-ip"], "192.168.1.40");
  assert.equal(h.authorization, "Bearer a");
  assert.equal(h.host, "my-mac.local:52144");
});

test("renderTrust: what it is given cannot end the script", () => {
  const out = renderTrust("<script>var EZP = /*EZP*/null;</script>", { caName: "</script><script>alert(1)</script>", n: "$&" });
  assert.equal(out.match(/<\/script>/g).length, 1);
  assert.match(out, /\$&/);
});

describe("the listener, against a scratch server", () => {
  let upstream, upPort, lan, port, dir, ca, seen = [], upgraded = null;
  const sockets = new Set();   // upgraded ones, which the server no longer tracks

  before(async () => {
    dir = mkdtempSync(join(tmpdir(), "ezp-lan-"));
    const authority = makeAuthority("EZPipeline CA test");
    ca = authority.cert;
    upstream = createServer((req, res) => {
      seen.push({ url: req.url, headers: req.headers });
      res.writeHead(200, { "content-type": "application/json", "set-cookie": ["a=1", "b=2"] });
      res.end(JSON.stringify({ url: req.url, headers: req.headers }));
    });
    upstream.on("upgrade", (req, socket) => {
      upgraded = req.headers;
      sockets.add(socket);
      socket.on("end", () => socket.end());
      socket.write("HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n\r\n");
      socket.on("data", (d) => socket.write(d));
    });
    await new Promise((r) => upstream.listen(0, "127.0.0.1", r));
    upPort = upstream.address().port;
    // A free port, kept as if from before.
    const probe = createNet();
    await new Promise((r) => probe.listen(0, "0.0.0.0", r));
    const free = probe.address().port;
    await new Promise((r) => probe.close(r));
    writeFileSync(join(dir, "lan-port"), String(free));
    lan = createLan({
      target: () => upPort,
      token: TOKEN,
      tls: async (names) => { const c = issue(authority, names); return { key: c.key, cert: c.cert, ca: authority.cert }; },
      trustPage: (v) => renderTrust("<html><script>var EZP = /*EZP*/null;</script></html>", v),
      portFile: join(dir, "lan-port"),
      names: async () => ({ name: "test-mac.local", addresses: ["127.0.0.1"] }),
    });
    const st = await lan.start();
    assert.equal(st.on, true, st.error ?? "");
    assert.equal(st.port, free);
    port = st.port;
  });

  after(async () => {
    await lan?.stop();
    upstream?.closeAllConnections();
    for (const s of sockets) s.destroy();
    await new Promise((r) => upstream.close(r));
    rmSync(dir, { recursive: true, force: true });
  });

  const https = (path, headers = {}) => new Promise((resolve, reject) => {
    const req = httpsRequest({ host: "127.0.0.1", port, path, ca, headers, agent: false }, (res) => {
      const chunks = [];
      res.on("data", (c) => chunks.push(c));
      res.on("end", () => resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks) }));
    });
    req.on("error", reject);
    req.end();
  });
  const http = (path, headers = {}) => new Promise((resolve, reject) => {
    const req = httpRequest({ host: "127.0.0.1", port, path, headers, agent: false }, (res) => {
      const chunks = [];
      res.on("data", (c) => chunks.push(c));
      res.on("end", () => resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks) }));
    });
    req.on("error", reject);
    req.end();
  });

  test("HTTPS: passed on to the server, saying which phone, vouched for", async () => {
    const r = await https("/api/instance?x=1", { "x-ezp-lan-key": "forged", "x-ezp-desktop-token": TOKEN });
    assert.equal(r.status, 200);
    const got = JSON.parse(r.body.toString());
    assert.equal(got.url, "/api/instance?x=1");
    assert.equal(got.headers["x-ezp-lan-key"], lanKey(TOKEN));
    assert.equal(got.headers["x-ezp-lan-ip"], "127.0.0.1");
    assert.equal(got.headers["x-ezp-desktop-token"], undefined);
    assert.deepEqual(r.headers["set-cookie"], ["a=1", "b=2"]);
  });

  test("HTTPS: the certificate names this computer, from the instance's authority", async () => {
    const cert = await new Promise((resolve, reject) => {
      const s = tlsConnect({ host: "127.0.0.1", port, ca, servername: "test-mac.local" }, () => { const c = s.getPeerX509Certificate(); s.end(); resolve(c); });
      s.on("error", reject);
    });
    assert.match(cert.subjectAltName, /DNS:test-mac\.local/);
    assert.match(cert.subjectAltName, /IP Address:127\.0\.0\.1/);
    assert.ok(cert.checkIssued(new X509Certificate(ca)));
  });

  test("HTTPS: /api/desktop is not answered here, and the server never hears of it", async () => {
    const before = seen.length;
    assert.equal((await https("/api/desktop/state")).status, 404);
    assert.equal((await https("/api/desktop")).status, 404);
    assert.equal(seen.length, before);
  });

  test("HTTPS: the trust page's check", async () => {
    const r = await https("/.ezp/trusted?t=1");
    assert.equal(r.status, 200);
    assert.equal(r.headers["content-type"], "image/gif");
  });

  test("HTTPS: live updates upgrade through, with the same headers", async () => {
    upgraded = null;
    const echoed = await new Promise((resolve, reject) => {
      const s = tlsConnect({ host: "127.0.0.1", port, ca, servername: "test-mac.local" }, () => {
        s.write("GET /socket.io/?EIO=4&transport=websocket HTTP/1.1\r\nHost: test-mac.local\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nX-EZP-Lan-Key: forged\r\n\r\n");
      });
      let buf = "";
      s.on("data", (d) => {
        buf += d;
        if (buf.includes("\r\n\r\n") && !buf.includes("ping")) s.write("ping");
        if (buf.endsWith("ping")) { s.end(); resolve(buf); }
      });
      s.on("error", reject);
    });
    assert.match(echoed, /^HTTP\/1\.1 101/);
    assert.equal(upgraded["x-ezp-lan-key"], lanKey(TOKEN));
    assert.equal(upgraded["x-ezp-lan-ip"], "127.0.0.1");
  });

  test("HTTP: the trust page, with what it shows filled in", async () => {
    const r = await http("/");
    assert.equal(r.status, 200);
    assert.match(r.headers["content-security-policy"], /default-src 'none'/);
    const vars = JSON.parse(/var EZP = (.*);<\/script>/.exec(r.body.toString())[1]);
    assert.equal(vars.port, port);
    assert.equal(vars.name, "test-mac.local");
    assert.deepEqual(vars.addresses, ["127.0.0.1"]);
    assert.equal(vars.caName, "EZPipeline CA test");
    assert.equal(vars.fingerprint, new X509Certificate(ca).fingerprint256);
  });

  test("HTTP: /ca.crt is the authority, to install", async () => {
    const r = await http("/ca.crt");
    assert.equal(r.headers["content-type"], "application/x-x509-ca-cert");
    assert.deepEqual(r.body, new X509Certificate(ca).raw);
  });

  test("HTTP: anything else goes to HTTPS, at a name this computer has", async () => {
    const r = await http("/pair?c=abc", { host: "evil.example:80" });
    assert.equal(r.status, 302);
    assert.equal(r.headers.location, `https://127.0.0.1:${port}/pair?c=abc`);
    const named = await http("/pair?c=abc", { host: `test-mac.local:${port}` });
    assert.equal(named.headers.location, `https://test-mac.local:${port}/pair?c=abc`);
  });

  test("stop: the port closes, and it says so", async () => {
    const st = await lan.stop();
    assert.equal(st.on, false);
    await assert.rejects(http("/"));
    // And starts again on the same port.
    const again = await lan.start();
    assert.equal(again.port, port);
  });
});

test("no address on any network: it says so, and does not listen", async () => {
  const dir = mkdtempSync(join(tmpdir(), "ezp-lan-"));
  const lan = createLan({ target: () => 1, token: TOKEN, tls: async () => { throw new Error("not asked"); }, trustPage: () => "", portFile: join(dir, "p"), names: async () => ({ name: "x.local", addresses: [] }) });
  const st = await lan.start();
  assert.equal(st.on, false);
  assert.match(st.error, /not on a network a phone can reach/);
  assert.equal(lan.running, false);
  rmSync(dir, { recursive: true, force: true });
});
