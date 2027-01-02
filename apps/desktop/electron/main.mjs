// The EZPipeline desktop app (design sheet section 17, f149–f154).
//
//   node scripts/launch.mjs                 dev: the repo's server (TypeScript, the machine's Node)
//   node scripts/launch.mjs --prod          the staged server (stage/server), as an installed app runs it
//   node scripts/launch.mjs --prod --smoke  start, load the page, ask the server, print, exit
//
// Connections (2.1.0, f185): this computer and any servers, switched from the tag at the
// top of the window (or Connections in the menu, ⌘1–⌘9). This computer's server keeps
// running behind while another is shown, unless Manage connections says not to.
// Each one is set up as one of two kinds, the first chosen at first launch:
//   On this computer   the app starts its own server (server.mjs) on 127.0.0.1, with its
//                      data in userData. Closing the window leaves it running in the menu
//                      bar or tray, so schedules and watches still run. Natively (the
//                      server this app carries), or in a container (2.1.0, f183): the
//                      release image on Docker or Podman, its data in a volume (engines.mjs).
//   Connect to a server  the window shows an EZPipeline that runs elsewhere. The app is a
//                      window onto it; quitting stops nothing there.

import { app, BrowserWindow, dialog, ipcMain, Menu, nativeImage, net, Notification, powerMonitor, powerSaveBlocker, safeStorage, session, shell, systemPreferences, Tray } from "electron";
import { createWriteStream, existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { hostOf, labelOf, launchTarget, normalize, toConfig, withoutServer, withServer } from "./connections.mjs";
import { containerPlan, detectEngines, engineLabel, localLost, startHint } from "./engines.mjs";
import { createLan, renderTrust } from "./lan.mjs";
import { createMover } from "./move.mjs";
import { allowedBase, createLoop, thisComputer } from "./runner.mjs";
import { createLocalServer, loginPath } from "./server.mjs";
import { cameraSettingsUrl, createPermissions } from "./camera.mjs";
import { nextZoom, zoomKey } from "./zoom.mjs";
import { createTouchId } from "./touchid.mjs";
import { createTray } from "./tray.mjs";
import { createUpdater } from "./update.mjs";
import { answerSentence } from "./answer.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const repo = join(here, "../../..");
const args = new Set(process.argv.slice(app.isPackaged ? 1 : 2));
const packaged = app.isPackaged;
const prod = packaged || args.has("--prod");
const smoke = args.has("--smoke");
const mac = process.platform === "darwin";
// Run from the repo, Electron reports its own version: the app's is in package.json.
const VERSION = packaged ? app.getVersion() : JSON.parse(readFileSync(join(here, "../package.json"), "utf8")).version;

// Name first: userData comes from it. A dev copy keeps its data apart from an installed one.
app.setName(prod ? "EZPipeline" : "EZPipeline Dev");
if (smoke) app.setPath("userData", mkdtempSync(join(tmpdir(), "ezp-smoke-")));
else if (process.env.EZP_USER_DATA) app.setPath("userData", process.env.EZP_USER_DATA);

if (!app.requestSingleInstanceLock()) app.exit(0);
app.on("second-instance", () => void openWindow());
if (process.env.EZP_NO_SANDBOX === "1") app.commandLine.appendSwitch("no-sandbox");

const userData = app.getPath("userData");
const UI = join(here, "ui");
const UI_URL = pathToFileURL(UI).href;
const PRELOAD = join(here, "preload.cjs");
const ICONS = join(here, "icons");

// ---------------------------------------------------------------------------
// What the person chose, kept in userData/desktop.json.
const configFile = join(userData, "desktop.json");
const readConfig = () => { try { return JSON.parse(readFileSync(configFile, "utf8")); } catch { return {}; } };
let config = readConfig();
const saveConfig = (patch) => { config = { ...config, ...patch }; mkdirSync(userData, { recursive: true }); writeFileSync(configFile, JSON.stringify(config, null, 2)); };

// ---------------------------------------------------------------------------
// A log per launch, kept in userData/logs: a desktop app has no console anyone reads.
let logFile = "", logStream, logged = 0;
function startLog() {
  try {
    const dir = join(userData, "logs");
    mkdirSync(dir, { recursive: true });
    logFile = join(dir, "desktop.log");
    try { renameSync(logFile, logFile.replace(/\.log$/, ".old.log")); } catch { /* first launch */ }
    logStream = createWriteStream(logFile, { flags: "w" });
    logStream.on("error", () => { logStream = undefined; });
  } catch { /* nowhere to write */ }
}
function log(text) {
  if (process.env.EZP_DEBUG) process.stderr.write(String(text).endsWith("\n") ? String(text) : `${text}\n`);
  if (!logStream || logged > 5 * 1024 ** 2) return;
  const s = String(text);
  logged += s.length;
  logStream.write(s.endsWith("\n") ? s : `${s}\n`);
}

// ---------------------------------------------------------------------------
let server = null;       // the local server, when running on this computer
let origin = "";         // what the window shows: http://127.0.0.1:<port>, or the server's
let win = null;
let tray = null;
let poll = null;
let lan = null;          // phones on the Wi-Fi reaching the local server (lan.mjs), when Settings › Your phone asks
let lanTried = 0;
let quitting = false, quitWhenDone = null;

const conns = () => normalize(config);
/** What the window shows: "local", a server's URL, or null (the first launch). */
const showing = () => (smoke ? "local" : conns().current);
const mode = () => (showing() === "local" ? "local" : showing() ? "remote" : null);
const reports = new Map();   // url -> what that server's page last told the tray (waiting, running), for the tag
/** On this computer: "native" (the server this app carries) or "container" (config.engine runs the image). */
const runtime = () => (!smoke && config.runtime === "container" ? "container" : "native");
const where = () => (showing() ? labelOf(conns(), showing()) : "This computer");

const updater = createUpdater({ app, net, BrowserWindow }, {
  version: VERSION,
  quit: () => void reallyQuit(),
  busy: () => tray?.busy ?? 0,
  onChange: (s) => { for (const w of BrowserWindow.getAllWindows()) w.webContents.send("ezp:update", s); tray?.refresh(); void report(); },
});

/** Requests from a page the app trusts: its own pages, or the EZPipeline the window shows. */
/** A page of EZPipeline's own: this app's, or the server the window shows. */
const trustedUrl = (u) => u.startsWith(UI_URL) || (!!origin && (u === origin || u.startsWith(`${origin}/`)));
function trusted(e) {
  return trustedUrl(e.senderFrame?.url ?? "");
}

function makeWindow({ width = 1360, height = 860, about = false } = {}) {
  const w = new BrowserWindow({
    width, height,
    minWidth: about ? width : 900, minHeight: about ? height : 600,
    resizable: !about, maximizable: !about, fullscreenable: !about,
    show: false,
    title: about ? "About EZPipeline" : "EZPipeline",
    backgroundColor: "#09090b",
    // The Mac title bar is drawn by the page (DesktopTitleBar), with the lights over it.
    ...(mac ? { titleBarStyle: "hidden", trafficLightPosition: { x: 14, y: 13 } } : { autoHideMenuBar: about }),
    icon: mac ? undefined : join(here, "../build/icon.png"),
    webPreferences: { preload: PRELOAD, contextIsolation: true, nodeIntegration: false, sandbox: true, spellcheck: false },
  });
  // No second windows, and nothing navigates off EZPipeline: links elsewhere open in the browser.
  w.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:/.test(url)) void shell.openExternal(url);
    return { action: "deny" };
  });
  w.webContents.on("will-navigate", (e, url) => {
    if (url.startsWith(UI_URL) || (origin && (url === origin || url.startsWith(`${origin}/`)))) return;
    e.preventDefault();
    if (/^https?:/.test(url)) void shell.openExternal(url);
  });
  // Ctrl+= zooms in on Windows and Linux as in a browser; the menu's Zoom In wants Ctrl+Shift+= there (zoom.mjs).
  if (!mac) w.webContents.on("before-input-event", (e, input) => {
    const key = zoomKey(input);
    if (key === null) return;
    e.preventDefault();
    w.webContents.setZoomLevel(nextZoom(w.webContents.getZoomLevel(), key));
  });
  w.once("ready-to-show", () => { if (!smoke) w.show(); });
  w.webContents.on("did-fail-load", (_e, code, desc, url) => log(`did-fail-load ${code} ${desc} ${url}`));
  return w;
}

/** The window, made if it was closed, at a path in the app (/runs/<id>). */
async function openWindow(path) {
  if (!win || win.isDestroyed()) {
    win = makeWindow();
    win.on("focus", () => tray?.seen());
    win.on("closed", () => { win = null; });
    if (!origin) { await win.loadFile(join(UI, "first-run.html")); return; }
    pageConnections = false;
    await win.loadURL(origin + (path ?? "/"));
  } else if (path && origin) {
    // In the page, without a reload: React Router listens for popstate.
    const ok = await win.webContents.executeJavaScript(`(() => { if (location.origin !== ${JSON.stringify(origin)}) return false; history.pushState({}, "", ${JSON.stringify(path)}); dispatchEvent(new PopStateEvent("popstate")); return true; })()`).catch(() => false);
    if (!ok) await win.loadURL(origin + path);
  }
  if (win.isMinimized()) win.restore();
  win.show();
  win.focus();
  return win;
}

// ---------------------------------------------------------------------------
// Running on this computer.
function starting(step) { win?.webContents.send("ezp:starting", step); }

/** The engine named, ready to run the image; or why not, in words. */
async function containerFor(engine = config.engine) {
  const engines = await detectEngines(await loginPath());
  const e = engines.find((x) => x.engine === engine);
  if (!e) throw Object.assign(new Error(`no ${engine} on this computer`), { say: `EZPipeline runs in a container on ${engineLabel(engine)}, which is not on this computer any more. Install it again, or choose to run natively.` });
  if (!e.running) throw Object.assign(new Error(`${e.engine} is not running`), { say: `EZPipeline runs in a container on ${e.label}, which is not running. ${startHint(e)} Then try again.` });
  return containerPlan({ engine: e.engine, bin: e.bin, socket: e.socket, userData, version: VERSION });
}

/** This computer's data, when it is gone (engines.mjs localLost); null when it is there or cannot be told. */
async function lostHere() {
  if (smoke) return null;
  try {
    const path = await loginPath();
    return await localLost({ config, userData, path, engines: config.runtime === "container" ? await detectEngines(path) : [], fileThere: existsSync });
  } catch (e) {
    log(`checking this computer's data: ${e?.stack ?? e}`);
    return null;
  }
}

/** The first-launch page, asking where EZPipeline should run: at first launch, after Change Server…, or when this computer's data is gone (`lost`, f197). */
async function askWhere(lost) {
  if (lost) log(`this computer's data is gone (${lost.where}): asking, not starting an empty one`);
  if (!win || win.isDestroyed()) {
    win = makeWindow({ width: 1040, height: 700 });
    win.on("closed", () => { win = null; });
  }
  await win.loadFile(join(UI, "first-run.html"), lost ? { query: { view: "lost", runtime: lost.runtime, ...(lost.engine ? { engine: lost.engine } : {}), where: lost.where } } : undefined);
}

async function startLocal() {
  const fresh = !readConfig().started;
  starting({ step: "data" });
  await launch({ runtime: runtime(), engine: config.engine });
  if (fresh) saveConfig({ started: new Date().toISOString() });
  starting({ step: "done" });
}

/** Starts the server on this computer, natively or in a container, and makes it the one the window and tray use. */
async function launch({ runtime: how, engine }) {
  const container = how === "container" ? await containerFor(engine) : null;
  server = createLocalServer({
    container,
    onPull: (p) => starting({ step: "image", ...p }),
    dir: packaged ? join(process.resourcesPath, "server") : join(here, "../stage/server"),
    dev: !prod,
    repo,
    userData,
    version: VERSION,
    log,
    onState: (s, err) => {
      log(`server ${s}`);
      if (s === "running") reported = "";   // a new server process knows nothing yet
      tray?.server(s === "running" ? "running" : s === "crashed" ? "stopped" : s);
      if (s === "starting") starting({ step: "server" });
      if (s === "crashed") void failed(err);
    },
  });
  if (!container) starting({ step: "database" });
  await lan?.stop();
  lan = lanFor(server);
  await server.start();
  if (showing() === "local") origin = server.origin;
  // The tray asks the server every few seconds, with the token only this app has.
  clearInterval(poll);
  poll = setInterval(async () => {
    if (!server?.running) return;
    try {
      const r = await fetch(`${server.origin}/api/desktop/state`, { headers: { "x-ezp-desktop-token": server.token }, signal: AbortSignal.timeout(4000) });
      if (!r.ok) return;
      const state = await r.json();
      tray?.set(state);
      follow(state.requests);
      void report();
    } catch { /* restarting */ }
  }, 2500);
  startRunner("local");
}

// ---------------------------------------------------------------------------
// Phones (2.1.0, f186): what a page asked for, done here; and what only the app knows, told
// to the server (POST /desktop/report), which shows it in Settings › Your phone and on a phone.
const TRUST = (() => { try { return readFileSync(join(UI, "trust.html"), "utf8"); } catch { return "<!doctype html><p>EZPipeline</p><script>var EZP=/*EZP*/null</script>"; } })();

function lanFor(s) {
  return createLan({
    target: () => Number(new URL(s.origin).port),
    token: s.token,
    tls: async (names) => {
      const r = await fetch(`${s.origin}/api/desktop/tls`, { method: "POST", headers: { "x-ezp-desktop-token": s.token, "content-type": "application/json" }, body: JSON.stringify({ names }), signal: AbortSignal.timeout(20_000) });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) throw Object.assign(new Error(answerSentence(j) ?? `the server answered ${r.status}`), { say: answerSentence(j) });
      return j;
    },
    trustPage: (v) => renderTrust(TRUST, v),
    portFile: join(userData, "lan-port"),
    log,
    onChange: () => void report(),
  });
}

/** Asked for from a page (GET /desktop/state's requests): phones on the Wi-Fi, an update. */
function follow(req) {
  if (!req || !lan) return;
  if (req.lan && !lan.running && Date.now() - lanTried > (lan.state.error ? 30_000 : 0)) {
    lanTried = Date.now();
    void lan.start();
  } else if (!req.lan && (lan.running || lan.state.error)) {
    void lan.stop();
  }
  if (req.update) {
    log("update: asked for from a page");
    if (updater.state.phase === "ready") updater.restart({ whenIdle: true });
    else void updater.download({ restart: true });
  }
}

let reported = "", reportedAt = 0;
/** What changed, or once a minute: a server that restarted has forgotten. */
async function report() {
  const s = server;
  if (!s?.running) return;
  const body = JSON.stringify({ lan: lan ? lan.state : null, update: { ...updater.state, os: process.platform }, origin: s.origin });
  if (body === reported && Date.now() - reportedAt < 60_000) return;
  reported = body;
  reportedAt = Date.now();
  try {
    const r = await fetch(`${s.origin}/api/desktop/report`, { method: "POST", headers: { "x-ezp-desktop-token": s.token, "content-type": "application/json" }, body, signal: AbortSignal.timeout(4000) });
    if (!r.ok) reported = "";
  } catch { reported = ""; }
}

// ---------------------------------------------------------------------------
// Running pipelines here for a server (2.4.0, f201; runner.mjs): Settings › Where it runs › Run
// pipelines on this Mac. One loop per server that turned it on: this computer's own ("local"),
// or one elsewhere (its address, https). Each server's runner secret is sealed with the
// system's keychain (safeStorage) in desktop.json's runners.
const RUNS = join(userData, "runs");
const loops = new Map();     // connection id → createLoop(…)
const busyBy = new Map();    // connection id → commands running here for it
let awake = null;            // powerSaveBlocker's id while any runs: a sleeping Mac stops a build

const seal = (s) => (safeStorage.isEncryptionAvailable() ? `safe:${safeStorage.encryptString(s).toString("base64")}` : `plain:${s}`);
const unseal = (v) => {
  try { return typeof v !== "string" ? null : v.startsWith("safe:") ? safeStorage.decryptString(Buffer.from(v.slice(5), "base64")) : v.startsWith("plain:") ? v.slice(6) : null; }
  catch { return null; }
};
const runnerConfig = () => config.runners ?? {};

/** The server a page is from, as a connection id: this computer's ("local"), or a server's address. */
function connectionOf(e) {
  const u = e.senderFrame?.url ?? "";
  if (server?.origin && (u === server.origin || u.startsWith(`${server.origin}/`))) return "local";
  const s = conns().servers.find((x) => u === x.url || u.startsWith(`${x.url}/`));
  return s ? s.url : null;
}

function keepAwake() {
  const n = [...busyBy.values()].reduce((a, b) => a + b, 0);
  if (n && awake === null) awake = powerSaveBlocker.start("prevent-app-suspension");
  else if (!n && awake !== null) { powerSaveBlocker.stop(awake); awake = null; }
}

/** Start asking a server for work, if it was turned on here. */
function startRunner(key) {
  const saved = runnerConfig()[key];
  const secret = unseal(saved?.secret);
  if (smoke || !saved?.on || !secret) return;
  if (key !== "local" && !allowedBase(key)) return;
  void loops.get(key)?.stop();
  loops.set(key, createLoop({
    base: () => (key === "local" ? server?.origin ?? "http://127.0.0.1:9" : key),
    secret, runsDir: RUNS, log,
    fetch: key === "local" ? fetch : (u, o) => net.fetch(u, o),
    hello: { os: process.platform, arch: process.arch, appVersion: VERSION },
    onBusy: (n) => { busyBy.set(key, n); keepAwake(); },
    onChange: () => { for (const w of BrowserWindow.getAllWindows()) w.webContents.send("ezp:runner"); },
  }));
  log(`runner: running pipelines here for ${key === "local" ? "this computer's server" : key}`);
}

async function stopRunner(key, opts) {
  const l = loops.get(key);
  loops.delete(key);
  busyBy.delete(key);
  keepAwake();
  await l?.stop(opts);
}

function runnerState(key) {
  if (!key) return { available: false, why: "Pipelines run here for the server this window shows." };
  if (key !== "local" && !allowedBase(key)) return { available: false, why: "Only for a server reached over HTTPS: what it sends runs on this computer." };
  const saved = runnerConfig()[key];
  return { available: true, id: saved?.id ?? null, on: !!saved?.on && loops.has(key), folder: RUNS, ...(loops.get(key)?.state ?? {}) };
}

// Moving between natively and a container (f184): Settings › Where it runs asks, the app does it.
const mover = createMover({
  userData, version: VERSION, log,
  config: () => config,
  saveConfig,
  current: () => server,
  stop: async () => { const s = server; clearInterval(poll); await lan?.stop(); await s?.stop(); if (server === s) server = null; },
  start: ({ runtime: how, engine }) => launch({ runtime: how, engine }),
  open: async (path) => { if (win && !win.isDestroyed() && origin) await win.loadURL(origin + path); },
  onChange: (s) => { for (const w of BrowserWindow.getAllWindows()) w.webContents.send("ezp:move", s); },
});

/** Connect: is there an EZPipeline at this address? */
async function probe(raw) {
  let u;
  try {
    const s = String(raw ?? "").trim();
    u = new URL(/^https?:\/\//i.test(s) ? s : `https://${s}`);
    if (!/^https?:$/.test(u.protocol)) throw new Error();
  } catch { return { ok: false, message: "That is not a web address. It looks like https://pipelines.example.com." }; }
  const at = u.origin;
  try {
    const r = await net.fetch(`${at}/api/instance`, { signal: AbortSignal.timeout(8000), headers: { accept: "application/json" } });
    const j = r.ok ? await r.json().catch(() => null) : null;
    if (!j || (j.app !== "ezpipeline" && typeof j.name !== "string")) return { ok: false, message: `Something answered at ${at}, but it is not EZPipeline.` };
    return { ok: true, origin: at, name: j.name || "EZPipeline", version: j.version ?? null, secure: u.protocol === "https:" };
  } catch (e) {
    const cert = /CERT|SSL|certificate/i.test(String(e?.message ?? e) + String(e?.cause ?? ""));
    return { ok: false, message: cert ? `${at} answered, but its HTTPS certificate is not valid.` : `Nothing answered at ${at}. Check the address, and that this computer can reach it.` };
  }
}

// ---------------------------------------------------------------------------
// Connections (f185): switching what the window shows.
let pageConnections = false;   // the page shown draws the tag and Manage connections (2.1 and later)

async function loadIn(url) {
  if (!win || win.isDestroyed()) {
    win = makeWindow();
    win.on("focus", () => tray?.seen());
    win.on("closed", () => { win = null; });
  }
  pageConnections = false;
  await win.loadURL(url);
  win.show();
  win.focus();
}

async function stopLocal() {
  const s = server;
  clearInterval(poll);
  server = null;
  await s?.stop().catch(() => {});
  tray?.server("stopped");
}

/** This computer's server, started behind a server the window shows (keepLocal). */
function startBehind() {
  if (server || !conns().local || !conns().keepLocal) return;
  // Gone, it stays stopped: choosing This computer asks what next (askWhere).
  lostHere()
    .then((lost) => (lost ? void tray?.server("stopped") : startLocal()))
    .catch((e) => { log(`this computer, behind: ${e?.stack ?? e}`); tray?.server("stopped"); });
}

/** Show a server: kept (with what its probe said, if it was probed), made current, at its sign-in if new. */
async function showServer(p) {
  const c0 = conns();
  const isNew = !c0.servers.some((x) => x.url === p.origin);
  const info = p.name !== undefined ? { name: p.name, version: p.version ?? null, lastSeen: new Date().toISOString() } : {};
  const c = { ...withServer(c0, { url: p.origin, ...info }), current: p.origin };
  saveConfig({ ...toConfig(c), choose: false });
  origin = p.origin;
  if (server && !c.keepLocal) await stopLocal();
  if (!server) tray?.server("running");
  appMenu();
  await loadIn(origin + (isNew ? "/login" : "/"));
}

/** Switch what the window shows: "local" or a server's URL. Each stays signed in. */
async function switchTo(id) {
  const c = conns();
  if (id === showing() && win && !win.isDestroyed()) return void openWindow();
  if (id === "local") {
    if (!c.local) return;
    saveConfig(toConfig({ ...c, current: "local" }));
    if (!server) {
      const lost = await lostHere();
      if (lost) return void (await askWhere(lost));
      if (win && !win.isDestroyed()) void win.loadFile(join(UI, "first-run.html"), { query: { view: "starting", ...(runtime() === "container" ? { engine: engineLabel(config.engine) } : {}) } });
      try { await startLocal(); } catch (e) { await failed(e); return; }
    }
    origin = server.origin;
    appMenu();
    await loadIn(origin + "/");
    return;
  }
  if (!c.servers.some((x) => x.url === id)) return;
  await showServer({ origin: id });
}

/** What the tag lists (f185): each connection, whether it answers, what is going and waiting there. */
async function connectionsView() {
  const c = conns();
  const ask = async (url) => {
    try {
      const r = await net.fetch(`${url}/api/instance`, { signal: AbortSignal.timeout(2500), headers: { accept: "application/json" } });
      const j = r.ok ? await r.json() : null;
      return j && (j.app === "ezpipeline" || typeof j.name === "string") ? j : null;
    } catch { return null; }
  };
  const servers = await Promise.all(c.servers.map(async (s) => {
    const j = await ask(s.url);
    // A server elsewhere says what runs and waits only while it is shown: kept a while after.
    const rep0 = reports.get(s.url);
    const rep = rep0 && (s.url === showing() || Date.now() - rep0.at < 15 * 60_000) ? rep0 : null;
    return {
      id: s.url, kind: "remote", label: labelOf(c, s.url), host: hostOf(s.url), url: s.url, renamed: !!s.label,
      reachable: !!j, name: j?.name ?? s.name ?? null, version: j?.version ?? s.version ?? null,
      lastSeen: j ? new Date().toISOString() : s.lastSeen ?? null, running: rep?.running ?? null, waiting: rep?.waiting ?? null, reportedAt: rep?.at ?? null,
    };
  }));
  const seen = servers.filter((v) => v.reachable);
  if (seen.length) {
    let next = conns();
    for (const v of seen) next = withServer(next, { url: v.url, name: v.name, version: v.version, lastSeen: v.lastSeen });
    saveConfig(toConfig(next));
  }
  let local = null;
  if (c.local) {
    let pipelines = null;
    if (server?.running) {
      try {
        const r = await fetch(`${server.origin}/api/desktop/inventory`, { headers: { "x-ezp-desktop-token": server.token }, signal: AbortSignal.timeout(2500) });
        if (r.ok) pipelines = (await r.json()).pipelines;
      } catch { /* starting */ }
    }
    local = {
      id: "local", kind: "local", label: "This computer", how: runtime() === "container" ? `In a container on ${engineLabel(config.engine)}` : "Natively",
      reachable: !!server?.running, running: server ? tray?.state.running.length ?? 0 : null, waiting: server ? tray?.state.waiting.length ?? 0 : null, pipelines,
    };
  }
  const byId = new Map([local, ...servers].filter(Boolean).map((x) => [x.id, x]));
  return { current: showing(), launch: launchTarget(c), launchChosen: c.launch, keepLocal: c.keepLocal, list: c.order.map((id) => byId.get(id)).filter(Boolean) };
}

/** Connections ▸ Manage / Add from the menu: the page's own, or the first-launch page for an older one. */
function openManage(add = false) {
  if (win && !win.isDestroyed() && pageConnections) { win.webContents.send("ezp:connections-open", { add }); win.show(); win.focus(); return; }
  void (async () => {
    if (!win || win.isDestroyed()) { win = makeWindow({ width: 1040, height: 700 }); win.on("closed", () => { win = null; }); }
    await win.loadFile(join(UI, "first-run.html"), { query: { view: "add" } });
    win.show();
  })();
}

async function failed(e) {
  console.error(String(e?.stack ?? e));
  log(`EZPipeline could not start: ${e?.stack ?? e}`);
  if (smoke) return reallyQuit(1);
  const { response } = await dialog.showMessageBox(win && !win.isDestroyed() ? win : undefined, {
    type: "error", title: "EZPipeline", message: "EZPipeline could not start its server",
    detail: `${e?.say ?? "Something went wrong as it started."}${logStream ? `\n\nWhat happened is in its log, ${logFile}.` : ""}`,
    buttons: ["Try Again", ...(logStream ? ["Open the Log"] : []), "Change Server…", "Quit"], defaultId: 0, noLink: true,
  }).catch(() => ({ response: 99 }));
  const b = ["again", ...(logStream ? ["log"] : []), "change", "quit"][response] ?? "quit";
  if (b === "again") { app.relaunch(); return reallyQuit(0); }
  if (b === "log") { await shell.openPath(logFile); return reallyQuit(1); }
  if (b === "change") return changeServer(true);
  return reallyQuit(1);
}

async function changeServer(skipAsk = false) {
  if (!skipAsk) {
    const local = mode() === "local";
    const { response } = await dialog.showMessageBox(win ?? undefined, {
      type: "question", message: "Change where EZPipeline runs?",
      detail: local ? `The server on this computer stops. Its pipelines and history stay in its ${runtime() === "container" ? `${engineLabel(config.engine)} volume` : "data folder"}, and come back if you choose this computer again.` : `This window stops showing ${where()}. Nothing on that server changes.`,
      buttons: ["Change…", "Cancel"], defaultId: 0, cancelId: 1, noLink: true,
    });
    if (response !== 0) return;
  }
  // The next launch asks again (first-run.html); the connections stay.
  saveConfig({ choose: true });
  app.relaunch();
  await reallyQuit(0);
}

// ---------------------------------------------------------------------------
// Quitting. A run going on this computer stops with the server, so it asks first.
async function reallyQuit(code = 0) {
  if (quitting && code === 0) return;
  quitting = true;
  clearInterval(poll);
  clearInterval(quitWhenDone);
  // A command running here for a server stops with the app: its run says so.
  await Promise.all([...loops.keys()].map((k) => stopRunner(k, { kill: true }))).catch(() => {});
  tray?.destroy();
  await lan?.stop().catch(() => {});
  await server?.stop().catch(() => {});
  updater.finish();
  // A smoke run's data was made for it, in the system's temp folder.
  if (smoke) { try { (await import("node:fs")).rmSync(userData, { recursive: true, force: true }); } catch { /* the system clears it */ } }
  app.exit(code);
}

app.on("before-quit", (e) => {
  if (quitting) return;
  e.preventDefault();
  void (async () => {
    // Half moved is the one state this app cannot put right on the next launch.
    if (mover.state.phase === "moving") {
      await dialog.showMessageBox(win ?? undefined, { type: "warning", message: "EZPipeline is moving", detail: "Quit once the move in Settings › Where it runs is done: it takes about a minute, and quitting in the middle could leave it half moved.", buttons: ["OK"], noLink: true });
      return;
    }
    const busy = server ? (tray?.busy ?? 0) : 0;
    if (busy && !smoke) {
      const r = tray.state.running[0];
      const { response } = await dialog.showMessageBox(win ?? undefined, {
        type: "warning", message: busy === 1 ? "Quit while a run is going?" : `Quit while ${busy} runs are going?`,
        detail: `${r ? `${r.pipeline} #${r.number} is at ${r.step ?? "its start"}. ` : ""}Quitting stops the server on this computer, and ${busy === 1 ? "the run is" : "the runs are"} marked stopped.`,
        buttons: ["Quit Now", "Quit When It Finishes", "Cancel"], defaultId: 2, cancelId: 2, noLink: true,
      });
      if (response === 2) return;
      if (response === 1) {
        clearInterval(quitWhenDone);
        quitWhenDone = setInterval(() => { if ((tray?.busy ?? 0) === 0) void reallyQuit(0); }, 2000);
        win?.close();
        return;
      }
    }
    await reallyQuit(0);
  })();
});

// Closing the window: on this computer the server keeps running in the tray. Connected
// elsewhere, a Mac keeps the app in the Dock and other systems quit.
app.on("window-all-closed", () => {
  if (quitting || smoke) return;
  if (server) {
    if (!config.toldTray && Notification.isSupported()) {
      saveConfig({ toldTray: true });
      new Notification({ title: "EZPipeline is still running", body: `Schedules and auto deploys keep going. It is in the ${mac ? "menu bar" : "tray"}; Quit is there.` }).show();
    }
    return;
  }
  if (!mac) void reallyQuit(0);
});
app.on("activate", () => void openWindow());

// ---------------------------------------------------------------------------
// What the pages may ask (preload.cjs).
ipcMain.handle("ezp:info", (e) => {
  if (!trusted(e)) return null;
  const c = server?.container;
  return {
    version: VERSION, electron: process.versions.electron, node: process.versions.node, platform: process.platform,
    mode: mode() ?? null, where: where(), server: mode() === "local" ? (server ? server.origin.replace("http://", "") : null) : origin || null,
    dataDir: server?.dataDir ?? null, logsDir: server?.logsDir ?? null, instance: tray?.state.instance ?? null, update: updater.state,
    runtime: mode() === "local" ? runtime() : null,
    container: c ? { engine: c.engine, label: c.label, image: c.image, name: c.name, volume: c.data } : null,
  };
});
ipcMain.handle("ezp:probe", (e, url) => (trusted(e) ? probe(url) : null));
/** Settings › Where it runs (f183): how this computer runs it, the copies kept here, and a move under way. */
ipcMain.handle("ezp:where", (e) => {
  if (!trusted(e) || mode() !== "local") return null;
  const c = server?.container;
  return {
    runtime: runtime(), engine: c?.engine ?? null, label: c?.label ?? null, image: c?.image ?? null, volume: c?.data ?? null,
    dataDir: server?.dataDir ?? null, address: origin ? origin.replace("http://", "") : null, version: VERSION,
    kept: config.kept ?? [], move: mover.state,
  };
});
ipcMain.handle("ezp:move", (e, what, arg) => {
  if (!trusted(e) || mode() !== "local") return null;
  if (what === "start") { void mover.start(arg); return mover.state; }
  if (what === "check-image") return mover.checkImage(String(arg));
  if (what === "delete-kept") return mover.deleteKept(String(arg));
  if (what === "clear") mover.clear();
  return mover.state;
});
/** Docker and Podman on this computer, for the first launch and Settings › Where it runs. */
ipcMain.handle("ezp:engines", async (e) => (trusted(e) ? (await detectEngines(await loginPath())).map(({ engine, label, version, running, note }) => ({ engine, label, version, running, note })) : null));
ipcMain.handle("ezp:choose", async (e, choice) => {
  if (!trusted(e) || !e.senderFrame.url.startsWith(UI_URL)) return { ok: false };
  saveConfig({ choose: false });
  if (choice?.mode === "remote") {
    const p = await probe(choice.url);
    if (!p.ok) return p;
    tray.start();
    await showServer(p);
    return { ok: true };
  }
  const inContainer = choice?.runtime === "container" && ["docker", "podman"].includes(choice?.engine);
  const before = { ...config };
  // A server already running here keeps its runtime: choosing this computer again opens it.
  if (!server) saveConfig({ runtime: inContainer ? "container" : "native", engine: inContainer ? choice.engine : null });
  saveConfig(toConfig({ ...normalize({ ...config, local: true }), current: "local" }));
  tray.start();
  try {
    if (!server) await startLocal();
    origin = server.origin;
    appMenu();
  } catch (err) {
    saveConfig({ ...toConfig(normalize(before)), runtime: before.runtime ?? null, engine: before.engine ?? null, local: before.local });
    await failed(err);
    return { ok: false };
  }
  await win.loadURL(origin + (choice?.then === "import" ? "/import" : "/"));
  return { ok: true };
});
ipcMain.handle("ezp:update", async (e, what) => {
  if (!trusted(e)) return null;
  if (what === "check") return updater.check({ manual: true });
  if (what === "download") void updater.download();
  // Update: one press downloads, checks and restarts once no run is going (design f182).
  if (what === "update") void updater.download({ restart: true });
  if (what === "cancel") updater.cancel();
  if (what === "restart") updater.restart();
  if (what === "restart-idle") updater.restart({ whenIdle: true });
  if (what === "dismiss") updater.dismiss();
  return updater.state;
});
ipcMain.on("ezp:state", (e, s) => {
  // Only the page of a server elsewhere reports; on this computer the server is asked directly.
  if (!trusted(e) || mode() !== "remote" || !s || typeof s !== "object") return;
  const list = (v) => (Array.isArray(v) ? v.slice(0, 20).map((r) => ({ id: String(r.id ?? ""), pipeline: String(r.pipeline ?? "").slice(0, 120), number: Number(r.number) || 0, step: r.step ? String(r.step).slice(0, 120) : null, percent: Math.max(0, Math.min(100, Number(r.percent) || 0)), endedAt: r.endedAt ? String(r.endedAt) : null })) : []);
  reports.set(origin, { running: list(s.running).length, waiting: list(s.waiting).length, at: Date.now() });
  // While this computer's server runs behind, the menu bar shows its runs.
  if (server) return;
  tray?.set({ instance: typeof s.instance === "string" ? s.instance.slice(0, 80) : undefined, running: list(s.running), waiting: list(s.waiting), failed: list(s.failed) });
});
ipcMain.handle("ezp:change-server", (e) => (trusted(e) ? changeServer() : null));
ipcMain.handle("ezp:connections", async (e, what, arg) => {
  if (!trusted(e)) return null;
  const c = conns();
  if (what === "list") { pageConnections = true; return connectionsView(); }
  if (what === "switch") { void switchTo(String(arg)); return { ok: true }; }
  if (what === "probe") return probe(String(arg ?? ""));
  if (what === "add") {
    const p = await probe(String(arg ?? ""));
    if (!p.ok) return p;
    void showServer(p);
    return p;
  }
  // The self-host wizard's new server (f185): kept, not shown; it is EZPipeline before it is kept.
  if (what === "remember") {
    const p = await probe(String(arg ?? ""));
    if (p.ok) saveConfig(toConfig(withServer(conns(), { url: p.origin, name: p.name, version: p.version ?? null, lastSeen: new Date().toISOString() })));
  }
  if (what === "rename" && arg && typeof arg.id === "string") {
    const label = String(arg.label ?? "").trim().slice(0, 60);
    saveConfig(toConfig({ ...c, servers: c.servers.map((x) => (x.url === arg.id ? { ...x, label: label || undefined } : x)) }));
  }
  if (what === "launch") {
    const id = String(arg ?? "last");
    if (id === "last" || id === "local" ? (id !== "local" || c.local) : c.servers.some((x) => x.url === id)) saveConfig({ launch: id });
  }
  if (what === "order" && Array.isArray(arg) && arg.length === c.order.length && c.order.every((id) => arg.includes(id))) saveConfig({ order: arg.map(String) });
  if (what === "keep-local") {
    saveConfig({ keepLocal: !!arg });
    if (!arg && server && showing() !== "local") await stopLocal();
    if (arg) startBehind();
  }
  if (what === "remove" && typeof arg === "string" && arg !== "local" && c.servers.some((x) => x.url === arg)) {
    // Forgets its sign-in here; nothing changes on the server.
    await session.defaultSession.clearStorageData({ origin: arg }).catch(() => {});
    reports.delete(arg);
    const next = withoutServer(c, arg);
    saveConfig(toConfig(next));
    if (showing() === null || c.current === arg) {
      if (next.current) void switchTo(next.current);
      else { origin = ""; void openManage(true); }
    }
  }
  appMenu();
  return connectionsView();
});
ipcMain.handle("ezp:show-data", (e) => (trusted(e) && server?.dataDir ? shell.openPath(server.dataDir) : null));
ipcMain.handle("ezp:show-log", (e) => (trusted(e) && logFile ? shell.showItemInFolder(logFile) : null));
ipcMain.handle("ezp:open-external", (e, url) => (trusted(e) && /^https:\/\//.test(String(url)) ? shell.openExternal(String(url)) : null));
// The system's camera switch for apps, when the camera was turned off for EZPipeline (f204).
ipcMain.handle("ezp:camera-settings", (e) => { const u = cameraSettingsUrl(process.platform); return trusted(e) && u ? shell.openExternal(u) : null; });

// Touch ID (2.2.0, f191): see touchid.mjs. Only the page the server on this computer serves.
const touchId = createTouchId({
  mac,
  server: () => server,
  local: () => mode() === "local",
  canPrompt: () => systemPreferences.canPromptTouchID(),
  prompt: (why) => systemPreferences.promptTouchID(why),
});
/** Settings › Where it runs › Run pipelines on this Mac (f201), for the server the page is from. */
ipcMain.handle("ezp:runner", async (e, what, arg) => {
  if (!trusted(e)) return null;
  const key = connectionOf(e);
  if (what === "computer") return thisComputer(VERSION);
  if (what === "open-folder") { mkdirSync(RUNS, { recursive: true }); return shell.openPath(RUNS); }
  const state = runnerState(key);
  if (!state.available || what === "state") return state;
  const saved = runnerConfig()[key];
  if (what === "enable") {
    const id = typeof arg?.id === "string" ? arg.id : "", secret = typeof arg?.secret === "string" ? arg.secret : "";
    if (id && /^ezr_[A-Za-z0-9_-]{30,}$/.test(secret)) saveConfig({ runners: { ...runnerConfig(), [key]: { id, secret: seal(secret), on: true } } });
    else if (saved?.secret && unseal(saved.secret)) saveConfig({ runners: { ...runnerConfig(), [key]: { ...saved, on: true } } });
    else return { ...state, error: "This computer has no runner for this server yet." };
    startRunner(key);
  } else if (what === "disable") {
    // Its runs wait, saying it is turned off. One that is going finishes.
    await stopRunner(key, { tell: true });
    if (saved) saveConfig({ runners: { ...runnerConfig(), [key]: { ...saved, on: false } } });
  } else if (what === "forget") {
    await stopRunner(key, { kill: true });
    const { [key]: _gone, ...rest } = runnerConfig();
    saveConfig({ runners: rest });
  }
  return runnerState(key);
});
ipcMain.handle("ezp:can-touchid", (e) => touchId.can(e.senderFrame?.url));
ipcMain.handle("ezp:touchid", (e, reason, challengeId) => touchId.ask(e.senderFrame?.url, reason, challengeId));

// ---------------------------------------------------------------------------
let about = null;
function openAbout() {
  if (about && !about.isDestroyed()) { about.focus(); return; }
  about = makeWindow({ width: 460, height: 520, about: true });
  about.on("closed", () => { about = null; });
  void about.loadFile(join(UI, "about.html"));
}

function appMenu() {
  const sep = { type: "separator" };
  const go = (path) => () => void openWindow(path);
  const updates = { label: "Check for Updates…", click: () => void checkNow() };
  const c = conns();
  const connections = { label: "Connections", submenu: [
    ...c.order.map((id, i) => ({ label: labelOf(c, id), type: "checkbox", checked: id === showing(), accelerator: i < 9 ? `CmdOrCtrl+${i + 1}` : undefined, click: () => void switchTo(id) })),
    ...(c.order.length ? [sep] : []),
    { label: "Add a Connection…", click: () => openManage(true) },
    { label: "Manage Connections…", click: () => openManage(false) },
  ] };
  Menu.setApplicationMenu(Menu.buildFromTemplate([
    ...(mac ? [{ label: "EZPipeline", submenu: [
      { label: "About EZPipeline", click: openAbout }, updates, sep,
      { label: "Settings…", accelerator: "Cmd+,", click: go("/settings") },
      { label: "Manage Connections…", click: () => openManage(false) }, sep,
      { role: "services" }, sep, { role: "hide" }, { role: "hideOthers" }, { role: "unhide" }, sep, { role: "quit" },
    ] }] : []),
    { label: "File", submenu: [
      { label: "Open EZPipeline", accelerator: "CmdOrCtrl+O", click: go() },
      { label: "Run a Pipeline…", accelerator: "CmdOrCtrl+R", click: go("/pipelines") },
      { label: "Import a Bundle…", click: go("/import") }, sep,
      ...(mac ? [{ role: "close" }] : [{ label: "Settings", click: go("/settings") }, { label: "Manage Connections…", click: () => openManage(false) }, sep, { role: "quit" }]),
    ] },
    { role: "editMenu" },
    connections,
    { label: "View", submenu: [{ role: "reload" }, ...(prod ? [] : [{ role: "toggleDevTools" }]), sep, { role: "resetZoom" }, mac ? { role: "zoomIn" } : { role: "zoomIn", accelerator: "Ctrl+=" }, { role: "zoomOut" }, sep, { role: "togglefullscreen" }] },
    { role: "windowMenu" },
    { role: "help", submenu: [
      { label: "Documentation", click: go("/docs") },
      ...(server?.dataDir ? [{ label: "Show Data Folder", click: () => void shell.openPath(server.dataDir) }] : []),
      ...(logFile ? [{ label: "Show the Log", click: () => shell.showItemInFolder(logFile) }] : []),
      { label: "EZPipeline on GitHub", click: () => void shell.openExternal("https://github.com/seanbrill/EZPIPELINE") },
      ...(mac ? [] : [sep, updates, { label: "About EZPipeline", click: openAbout }]),
    ] },
  ]));
}

/** Check for Updates… from a menu: every outcome gets an answer. */
async function checkNow() {
  const s = await updater.check({ manual: true });
  if (["available", "downloading", "ready"].includes(s.phase)) { await openWindow(); return; }
  const msg = s.phase === "current" || s.phase === "updated" ? { type: "info", message: "EZPipeline is up to date.", detail: `You have ${s.current}, the newest version.` }
    : { type: s.phase === "failed" ? "warning" : "info", message: s.version ? `EZPipeline ${s.version} is out.` : "EZPipeline could not check for updates.", detail: `${s.message ?? ""}`, page: s.page };
  const { response } = await dialog.showMessageBox(win ?? undefined, { ...msg, buttons: msg.page ? ["Open the Downloads Page", "Close"] : ["OK"], defaultId: 0, noLink: true });
  if (msg.page && response === 0) void shell.openExternal(msg.page);
}

// ---------------------------------------------------------------------------
app.whenReady().then(async () => {
  startLog();
  log(`EZPipeline ${VERSION} on ${process.platform}-${process.arch}, Electron ${process.versions.electron}, ${prod ? "prod" : "dev"}, started ${new Date().toString()}`);
  if (mac && !smoke) app.dock?.setIcon(nativeImage.createFromPath(join(here, "../build/icon.png")));
  // No microphone or location; the camera only for a profile picture (camera.mjs).
  session.defaultSession.setPermissionRequestHandler(createPermissions({
    mac, trustedUrl,
    cameraStatus: () => systemPreferences.getMediaAccessStatus("camera"),
    askCamera: () => systemPreferences.askForMediaAccess("camera"),
  }));

  tray = createTray({ app, Tray, Menu, nativeImage, Notification }, {
    icons: ICONS, where,
    openRun: (id) => void openWindow(`/runs/${encodeURIComponent(id)}`),
    openWindow: (p) => void openWindow(p),
    runPipeline: () => void openWindow("/pipelines"),
    checkUpdates: () => void checkNow(),
    downloadUpdate: () => { void openWindow(); void updater.download(); },
    restartToUpdate: () => updater.restart({ whenIdle: true }),
    update: () => updater.state,
    quit: () => app.quit(),
    loginItem: { get: () => app.getLoginItemSettings().openAtLogin, set: (on) => { app.setLoginItemSettings({ openAtLogin: on, openAsHidden: true }); tray.refresh(); } },
    notify: { get: () => config.notify !== false, set: (on) => { saveConfig({ notify: on }); tray.refresh(); } },
    onBadge: (kind) => { if (process.platform === "win32" && win && !win.isDestroyed()) win.setOverlayIcon(kind ? nativeImage.createFromPath(join(ICONS, `overlay-${kind}.png`)) : null, kind === "fail" ? "A run failed" : kind === "wait" ? "A run is waiting for you" : ""); },
  });

  try {
    const c = conns();
    const target = smoke ? "local" : config.choose ? null : launchTarget(c);
    // This computer, set up before, with its data gone (a reset of Docker's disk): asked, not started empty.
    const lost = target === "local" ? await lostHere() : null;
    if (!target || lost) {
      // First launch (f149, f183), Change Server…, or lost (f197): the page asks, and ezp:choose does the rest.
      appMenu();
      await askWhere(lost);
      return;
    }
    if (!smoke) tray.start();
    if (!smoke && target !== showing()) saveConfig(toConfig({ ...c, current: target }));
    if (target !== "local") {
      origin = target;
      appMenu();
      await openWindow("/");
      // This computer keeps running behind, so its schedules and auto deploys go on.
      startBehind();
    } else {
      // The window first, saying it is starting (f150), then the server.
      if (!smoke) {
        win = makeWindow({ width: 1360, height: 860 });
        win.on("focus", () => tray?.seen());
        win.on("closed", () => { win = null; });
        void win.loadFile(join(UI, "first-run.html"), { query: { view: "starting", ...(runtime() === "container" ? { engine: engineLabel(config.engine) } : {}) } });
      }
      await startLocal();
      appMenu();
      if (smoke) {
        win = makeWindow();
        await win.loadURL(origin);
        const instance = await win.webContents.executeJavaScript("fetch('/api/instance').then(r => r.json())");
        const title = await win.webContents.executeJavaScript("document.title");
        const bridge = await win.webContents.executeJavaScript("typeof window.ezpDesktop?.info");
        const state = await (await fetch(`${origin}/api/desktop/state`, { headers: { "x-ezp-desktop-token": server.token } })).json();
        console.log(JSON.stringify({ smoke: "ok", title, instance, bridge, state }));
        return reallyQuit(instance?.app === "ezpipeline" && bridge === "function" ? 0 : 1);
      }
      await win.loadURL(origin);
    }
    updater.start();
    // A new version shows soon after it is out: on waking (once the network is back) and on
    // coming to the front, as well as every 30 minutes (update.mjs).
    powerMonitor.on("resume", () => setTimeout(() => updater.nudge(), 30_000).unref?.());
    app.on("browser-window-focus", () => updater.nudge());
    for (const key of Object.keys(runnerConfig())) if (key !== "local") startRunner(key);
  } catch (e) {
    await failed(e);
  }
});
