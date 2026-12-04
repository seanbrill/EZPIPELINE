// Phones on the Wi-Fi (2.1.0, design f186 step 1, f187 ①): when Settings › Your phone turns it
// on, the app answers this computer's network on one port, as well as 127.0.0.1.
//
//   https://<name>.local:<port>/…   and https://<address>:<port>/…
//       EZPipeline, passed on to the server on 127.0.0.1, with a certificate from the
//       instance's own small authority (the server makes and keeps it: POST /desktop/tls).
//       Each request says which phone address it came from (x-ezp-lan-ip), vouched for by a
//       key only this app and its server know (x-ezp-lan-key); anything a phone sends in an
//       x-ezp-* header is dropped first. /api/desktop is not answered here at all.
//   http://<address>:<port>/
//       The page that walks a phone through trusting that authority (ui/trust.html), the
//       sign-in code in its #hash (never sent here), and /ca.crt, the authority to install.
//       Anything else over plain HTTP is sent on to the same place over HTTPS.
//
// One port does both: a TLS connection starts with the byte 0x16 (a handshake record), and
// plain HTTP never does. The port is kept (userData/lan-port), so a Home Screen app on a
// phone, which remembers its address, still works after a restart.
//
// Plain Node, no Electron: the tests start it against a scratch server.

import { execFile } from "node:child_process";
import { createHash, X509Certificate } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { createServer as createHttp, request as httpRequest } from "node:http";
import { createServer as createHttps } from "node:https";
import { connect, createServer as createNet } from "node:net";
import { hostname, networkInterfaces } from "node:os";

export const DEFAULT_PORT = 52144;
export const TRUSTED_PATH = "/.ezp/trusted";

// Virtual machines, containers, VPNs and Apple's peer-to-peer links: not where a phone is.
const SKIP_IFACE = /^(lo|docker|br-|veth|virbr|utun|awdl|llw|bridge|vboxnet|vmnet|tun|tap|ipsec|gif|stf|anpi|zt|tailscale|wg|vEthernet|Loopback)/i;
const PRIVATE = /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/;

/** This computer's IPv4 addresses a phone on the same network can reach: private ones, Wi-Fi and Ethernet first. */
export function lanAddresses(ifaces = networkInterfaces()) {
  const found = [];
  for (const [name, list] of Object.entries(ifaces)) {
    if (SKIP_IFACE.test(name)) continue;
    for (const a of list ?? []) {
      if (a.internal || (a.family !== "IPv4" && a.family !== 4) || a.address.startsWith("169.254.")) continue;
      found.push({ name, address: a.address });
    }
  }
  const rank = (n) => (/^(en0|wlan|wlp|wl|wi-?fi)/i.test(n) ? 0 : /^(en|eth|enp|ethernet)/i.test(n) ? 1 : 2);
  found.sort((a, b) => (PRIVATE.test(a.address) ? 0 : 1) - (PRIVATE.test(b.address) ? 0 : 1) || rank(a.name) - rank(b.name));
  return [...new Set(found.map((a) => a.address))];
}

/** This computer's name on the network: its Bonjour name on a Mac (scutil), its host name elsewhere, + .local. */
export function localName(platform = process.platform, run = execFile) {
  const clean = (s) => String(s ?? "").trim().split(".")[0].toLowerCase().replace(/[^a-z0-9-]/g, "-").replace(/^-+|-+$/g, "");
  return new Promise((resolve) => {
    const fallback = () => { const h = clean(hostname()); resolve(h ? `${h}.local` : null); };
    if (platform !== "darwin") return fallback();
    run("scutil", ["--get", "LocalHostName"], { timeout: 3000 }, (err, out) => {
      const n = clean(out);
      if (err || !n) return fallback();
      resolve(`${n}.local`);
    });
  });
}

/** The key the server checks x-ezp-lan-ip against (apps/server/src/services/phone/desktopLink.ts). */
export const lanKey = (token) => createHash("sha256").update(`lan:${token}`).digest("hex");

const ipOf = (socket) => String(socket?.remoteAddress ?? "").replace(/^::ffff:/, "");

/** What goes on to the server: the phone's headers without anything claiming to be from the app, and who it is. */
export function forwardHeaders(raw, ip, key) {
  const out = {};
  for (const [k, v] of Object.entries(raw)) {
    const l = k.toLowerCase();
    if (l.startsWith("x-ezp-") || l === "x-forwarded-for" || l === "x-forwarded-host" || l === "x-forwarded-proto" || l === "forwarded") continue;
    out[l] = v;
  }
  out["x-ezp-lan-ip"] = ip;
  out["x-ezp-lan-key"] = key;
  out["x-forwarded-proto"] = "https";
  return out;
}

const NOT_HERE = /^\/api\/desktop(\/|\?|$)/;
const GIF = Buffer.from("R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7", "base64");

/**
 * The listener. It is told where the server is and how to get a certificate; start() and
 * stop() follow what Settings › Your phone asks for, and state() is what the app reports.
 *
 * @param o.target     () => the server's port on 127.0.0.1, now (it moves when the server restarts)
 * @param o.token      the desktop token the server was started with
 * @param o.tls        (names) => Promise<{ key, cert, ca }> PEMs, from POST /desktop/tls
 * @param o.trustPage  (vars) => the trust page's HTML
 * @param o.portFile   where the port is kept
 * @param o.names      () => Promise<{ name, addresses }>, for the tests
 */
export function createLan({ target, token, tls, trustPage, portFile, log = () => {}, names = defaultNames, onChange = () => {} }) {
  const key = lanKey(token);
  let front = null, httpsSrv = null, plain = null;
  let state = { on: false, port: null, names: [], addresses: [], error: null };
  let ca = null;      // { der, name, fingerprint }
  let watch = null;
  let starting = null;
  const conns = new Set();   // every connection, live updates included, so stop() ends them all

  const set = (patch) => { state = { ...state, ...patch }; onChange(state); };
  const hosts = () => [...state.names, ...state.addresses];

  async function certificate() {
    const { name, addresses } = await names();
    const want = [...(name ? [name] : []), ...addresses];
    if (!addresses.length) throw Object.assign(new Error("no network address"), { say: "This computer is not on a network a phone can reach. Join the Wi-Fi your phone is on." });
    const c = await tls(want);
    const x = new X509Certificate(c.ca);
    ca = { der: x.raw, name: (/CN=([^\n,]+)/.exec(x.subject) ?? [])[1] ?? "EZPipeline CA", fingerprint: x.fingerprint256 };
    return { key: c.key, cert: c.cert, name, addresses };
  }

  function proxy(req, res) {
    const url = req.url ?? "/";
    if (NOT_HERE.test(url)) { res.writeHead(404, { "content-type": "application/json" }); res.end('{"error":"Not found"}'); return; }
    if (url.split("?")[0] === TRUSTED_PATH) {
      res.writeHead(200, { "content-type": "image/gif", "cache-control": "no-store", "access-control-allow-origin": "*" });
      res.end(GIF);
      return;
    }
    const up = httpRequest({ host: "127.0.0.1", port: target(), method: req.method, path: url, headers: forwardHeaders(req.headers, ipOf(req.socket), key) }, (r) => {
      const h = { ...r.headers };
      delete h.connection; delete h["keep-alive"];
      res.writeHead(r.statusCode ?? 502, h);
      r.pipe(res);
    });
    up.on("error", () => {
      if (!res.headersSent) res.writeHead(502, { "content-type": "text/plain; charset=utf-8" });
      res.end("EZPipeline on this computer is not answering. It may be restarting: try again in a moment.");
    });
    req.pipe(up);
  }

  // Live updates (socket.io): the upgrade, passed on as it came, with the same headers.
  function upgrade(req, socket, head) {
    if (NOT_HERE.test(req.url ?? "")) return socket.destroy();
    const up = connect(target(), "127.0.0.1", () => {
      let s = `${req.method} ${req.url} HTTP/1.1\r\n`;
      for (const [k, v] of Object.entries(forwardHeaders(req.headers, ipOf(socket), key))) for (const one of [].concat(v)) s += `${k}: ${one}\r\n`;
      up.write(`${s}\r\n`);
      if (head?.length) up.write(head);
      socket.pipe(up).pipe(socket);
    });
    up.on("error", () => socket.destroy());
    socket.on("error", () => up.destroy());
    up.on("close", () => socket.destroy());
    socket.on("close", () => up.destroy());
  }

  function insecure(req, res) {
    const path = (req.url ?? "/").split("?")[0];
    const host = String(req.headers.host ?? "").replace(/:\d+$/, "").toLowerCase();
    const known = hosts().includes(host) ? host : state.addresses[0];
    if (path === "/ca.crt" && ca) {
      res.writeHead(200, { "content-type": "application/x-x509-ca-cert", "content-disposition": 'attachment; filename="EZPipeline-CA.crt"', "cache-control": "no-store" });
      res.end(ca.der);
      return;
    }
    if (path === "/" || path === "/index.html") {
      res.writeHead(200, {
        "content-type": "text/html; charset=utf-8", "cache-control": "no-store", "x-frame-options": "DENY", "referrer-policy": "no-referrer",
        "content-security-policy": "default-src 'none'; img-src https: data:; style-src 'unsafe-inline'; script-src 'unsafe-inline'; base-uri 'none'; form-action 'none'",
      });
      res.end(trustPage({ port: state.port, name: state.names[0] ?? null, addresses: state.addresses, caName: ca?.name ?? "EZPipeline CA", fingerprint: ca?.fingerprint ?? "" }));
      return;
    }
    if (path === "/favicon.ico") { res.writeHead(204); res.end(); return; }
    res.writeHead(302, { location: `https://${known}:${state.port}${req.url ?? "/"}` });
    res.end();
  }

  async function start() {
    if (front) return state;
    if (starting) return starting;
    starting = (async () => {
      try {
        const c = await certificate();
        httpsSrv = createHttps({ key: c.key, cert: c.cert, minVersion: "TLSv1.2" }, proxy);
        httpsSrv.on("upgrade", upgrade);
        httpsSrv.on("tlsClientError", () => {});   // a phone that does not trust it yet
        plain = createHttp(insecure);
        const f = createNet((socket) => {
          conns.add(socket);
          socket.on("close", () => conns.delete(socket));
          socket.on("error", () => {});
          socket.setTimeout(20_000, () => socket.destroy());
          socket.once("data", (buf) => {
            socket.setTimeout(0);
            socket.pause();
            socket.unshift(buf);
            (buf[0] === 0x16 ? httpsSrv : plain).emit("connection", socket);
            process.nextTick(() => socket.resume());
          });
        });
        const port = await listen(f, savedPort());
        front = f;
        try { writeFileSync(portFile, String(port)); } catch { /* kept next time */ }
        log(`phones: listening on ${port} at ${[c.name, ...c.addresses].filter(Boolean).join(", ")}`);
        set({ on: true, port, names: c.name ? [c.name] : [], addresses: c.addresses, error: null });
        // A new network (or a new address on it): a certificate that names it.
        watch = setInterval(() => void refresh(), 30_000);
        watch.unref?.();
      } catch (e) {
        log(`phones: not listening: ${e?.message ?? e}`);
        await close();
        set({ on: false, port: null, error: e?.say ?? `This computer could not answer phones: ${e?.message ?? e}` });
      } finally { starting = null; }
      return state;
    })();
    return starting;
  }

  async function refresh() {
    if (!front) return;
    const { name, addresses } = await names();
    const same = addresses.join() === state.addresses.join() && (name ?? "") === (state.names[0] ?? "");
    if (same) return;
    try {
      const c = await certificate();
      httpsSrv.setSecureContext({ key: c.key, cert: c.cert });
      log(`phones: now at ${[c.name, ...c.addresses].filter(Boolean).join(", ")}`);
      set({ names: c.name ? [c.name] : [], addresses: c.addresses, error: null });
    } catch (e) { set({ addresses, error: e?.say ?? null }); }
  }

  function savedPort() {
    try { const p = Number(readFileSync(portFile, "utf8").trim()); if (p > 1024 && p < 65536) return p; } catch { /* first time */ }
    return DEFAULT_PORT;
  }

  async function close() {
    clearInterval(watch);
    watch = null;
    const f = front;
    front = null;
    const closed = f ? new Promise((r) => f.close(() => r())) : null;
    for (const c of conns) c.destroy();
    conns.clear();
    await closed;
    httpsSrv = plain = null;
  }

  return {
    get state() { return state; },
    get running() { return !!front; },
    start,
    refresh,
    async stop() {
      if (starting) await starting;
      if (!front && !state.on && !state.error) return state;
      await close();
      log("phones: stopped");
      set({ on: false, port: null, names: [], addresses: [], error: null });
      return state;
    },
  };
}

/** Listen on all of this computer's addresses: the kept port, else 52144, else any. */
function listen(server, want) {
  const tryPort = (p) => new Promise((resolve, reject) => {
    const fail = (e) => { server.off("listening", ok); reject(e); };
    const ok = () => { server.off("error", fail); resolve(server.address().port); };
    server.once("error", fail);
    server.once("listening", ok);
    server.listen(p, "0.0.0.0");
  });
  return tryPort(want).catch(() => (want !== DEFAULT_PORT ? tryPort(DEFAULT_PORT) : Promise.reject(new Error("taken")))).catch(() => tryPort(0));
}

async function defaultNames() {
  return { name: await localName(), addresses: lanAddresses() };
}

/** ui/trust.html with what it needs, as JSON a script cannot be broken out of. */
export function renderTrust(html, vars) {
  const json = JSON.stringify(vars).replace(/</g, "\\u003c").replace(/[\u2028\u2029]/g, "");
  return html.replace("/*EZP*/null", () => json);
}
