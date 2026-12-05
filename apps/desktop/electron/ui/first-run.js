// First launch (f149, f150). The app (main.mjs) does the work; this page asks and shows.
const $ = (id) => document.getElementById(id);
const d = window.ezpDesktop;
if (d?.platform === "darwin") document.body.classList.add("mac");
const show = (id) => { for (const v of ["choose", "starting", "connect"]) $(v).hidden = v !== id; };

let mode = "local";
let runtime = "native";
let engine = null;
let engines = null;   // [{ engine, label, version, running, note }], once looked for
/** This computer's data is gone (f197, main.mjs askWhere): what it ran as, and where its data was. */
const lost = new URLSearchParams(location.search).get("view") === "lost" ? Object.fromEntries(new URLSearchParams(location.search)) : null;
const mac = d?.platform === "darwin";
for (const el of document.querySelectorAll(".this-computer")) el.textContent = mac ? "this Mac" : "this computer";
for (const el of document.querySelectorAll(".tray-word")) el.textContent = mac ? "menu bar" : "tray";
if (!mac) $("native-tools").textContent = d?.platform === "win32" ? "PowerShell, az, docker" : "your package manager's tools, az, docker";

const modes = [...document.querySelectorAll("[data-mode]")].filter((el) => el.getAttribute("role") === "radio");
const ways = [...document.querySelectorAll(".hw")];
const short = (v) => (v ? String(v).split(".").slice(0, 2).join(".") : "");
const chosen = () => engines?.find((e) => e.engine === engine) ?? null;

function render() {
  for (const el of modes) el.setAttribute("aria-checked", String(el.dataset.mode === mode));
  for (const box of document.querySelectorAll(".opt2")) box.classList.toggle("on", box.dataset.mode === mode);
  const none = engines !== null && engines.length === 0;
  for (const w of ways) {
    w.setAttribute("aria-checked", String(w.dataset.runtime === runtime));
    w.tabIndex = w.dataset.runtime === runtime ? 0 : -1;
  }
  const cont = ways.find((w) => w.dataset.runtime === "container");
  cont.setAttribute("aria-disabled", String(none));
  $("none").hidden = !(mode === "local" && none);
  // The engines, each with whether it answers now.
  const box = $("engs");
  if (engines === null) box.innerHTML = '<span class="faint sm">Looking for Docker and Podman…</span>';
  else if (!engines.length) box.innerHTML = '<span class="faint sm">Neither is on this computer.</span>';
  else {
    box.replaceChildren(...engines.map((e) => {
      const b = document.createElement("button");
      b.className = "eng";
      b.type = "button";
      b.setAttribute("role", "radio");
      b.setAttribute("aria-checked", String(e.engine === engine));
      b.dataset.engine = e.engine;
      b.innerHTML = '<span class="radio2"></span><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M21 8a2 2 0 0 0-1-1.7l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.7l7 4a2 2 0 0 0 2 0l7-4a2 2 0 0 0 1-1.7Z"/><path d="M3.3 7 12 12l8.7-5M12 22V12"/></svg>';
      b.append(`${e.label} ${short(e.version)}`.trim());
      const ok = document.createElement("span");
      ok.className = `okt${e.running ? "" : " off"}`;
      ok.textContent = e.note;
      b.append(ok);
      // A stopped one is looked at again: it may have been started since.
      b.addEventListener("click", (ev) => { ev.stopPropagation(); engine = e.engine; runtime = "container"; render(); if (!e.running) void look(); });
      return b;
    }));
  }
  const c = chosen();
  const stopped = runtime === "container" && c && !c.running;
  $("eng-hint").hidden = !stopped;
  if (stopped) $("eng-hint").textContent = c.engine === "docker" ? `Docker is not running. Start Docker Desktop, then click it again.` : `Podman's machine is not running. Start it (podman machine start, or Podman Desktop), then click it again.`;
  const blocked = mode === "local" && runtime === "container" && (!c || !c.running);
  $("go").disabled = blocked;
  $("import").hidden = mode !== "local";
  $("go").firstChild.textContent = mode === "local" ? (lost ? "Start a new one" : "Start EZPipeline") : "Connect to a server";
  $("go-hint").textContent = mode === "local" ? "Change it later in Settings › Where it runs." : "You give the address next.";
}

async function look() {
  engines = null;
  render();
  try { engines = (await d?.engines?.()) ?? []; } catch { engines = []; }
  // Recommended: a container, on the first engine that is running. Else natively.
  const up = engines.find((e) => e.running);
  if (!engine || !engines.some((e) => e.engine === engine)) engine = up?.engine ?? engines[0]?.engine ?? null;
  if (runtime !== "native" || !look.done) runtime = up ? "container" : "native";
  look.done = true;
  render();
}

for (const el of modes) el.addEventListener("click", () => { mode = el.dataset.mode; render(); });
for (const w of ways) {
  w.addEventListener("click", () => {
    if (w.getAttribute("aria-disabled") === "true") return;
    runtime = w.dataset.runtime;
    render();
  });
  w.addEventListener("keydown", (e) => {
    if (e.key === " " || e.key === "Enter") { e.preventDefault(); w.click(); }
    if (["ArrowDown", "ArrowUp"].includes(e.key)) { e.preventDefault(); const n = ways[(ways.indexOf(w) + 1) % ways.length]; n.focus(); n.click(); }
  });
}
$("recheck").addEventListener("click", () => void look());

// Starting: the app says each step as it is done.
const ORDER = ["data", "image", "database", "server", "done"];
/** In a container: the engine, then the image (with how far it has got), then the container. */
function containerSteps(label) {
  const row = (k) => document.querySelector(`.chk [data-step="${k}"]`);
  row("data").querySelector(".t").textContent = `${label} is running`;
  row("image").hidden = false;
  row("database").hidden = true;
  row("server").querySelector(".t").textContent = "Starting the container on 127.0.0.1";
}
function step(s, p) {
  const at = ORDER.indexOf(s);
  if (s === "image" && p?.text) {
    const row = document.querySelector('.chk [data-step="image"]');
    row.hidden = false;
    row.querySelector(".t").textContent = p.text;
  }
  for (const el of document.querySelectorAll(".chk div")) {
    const i = ORDER.indexOf(el.dataset.step);
    el.className = i < at || s === "done" ? "done" : i === at ? "now" : "";
    el.firstElementChild.outerHTML = i < at || s === "done"
      ? '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M20 6 9 17l-5-5"/></svg>'
      : i === at ? '<span class="spin"></span>' : '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="9"/></svg>';
  }
  const pulled = s === "image" && p?.total ? p.done / p.total : 0;
  $("bar").style.width = `${[15, 20 + Math.round(pulled * 45), 70, 80, 100][Math.max(0, at)]}%`;
}
d?.onStarting?.((s) => step(s.step, s));

async function startLocal(then) {
  show("starting");
  const c = runtime === "container" ? chosen() : null;
  if (c) containerSteps(c.label);
  step("data");
  const r = await d.choose({ mode: "local", then, runtime: c ? "container" : "native", engine: c?.engine ?? null });
  if (!r?.ok) show("choose");
}
$("go").addEventListener("click", () => { if (mode === "local") void startLocal(); else { show("connect"); $("url").focus(); } });
$("import").addEventListener("click", () => void startLocal("import"));
// Add a connection (Connections ▸ Add from the menu): Back returns to what the window showed.
const adding = new URLSearchParams(location.search).get("view") === "add";
$("back").addEventListener("click", () => { if (adding && history.length > 1) history.back(); else show("choose"); });

// Connect: check the address, say what is there, then go.
let checked = null;
$("url").addEventListener("input", () => { checked = null; $("found").hidden = true; $("err").hidden = true; $("connect-go").textContent = "Check this address"; });
$("connect-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const btn = $("connect-go");
  btn.disabled = true;
  try {
    if (checked) {
      btn.textContent = "Opening…";
      const r = await d.choose({ mode: "remote", url: checked });
      if (!r?.ok) { $("err-text").textContent = r?.message ?? "It could not be opened."; $("err").hidden = false; btn.textContent = "Check this address"; checked = null; }
      return;
    }
    btn.textContent = "Checking…";
    const p = await d.probe($("url").value);
    if (!p?.ok) { $("err-text").textContent = p?.message ?? "Nothing answered."; $("err").hidden = false; $("found").hidden = true; btn.textContent = "Check this address"; return; }
    checked = p.origin;
    $("found-name").textContent = p.name;
    $("found-meta").textContent = [p.version ? `EZPipeline v${p.version}` : "EZPipeline", p.secure ? "HTTPS" : "Not encrypted (http): only use this on a network you trust"].join(" · ");
    $("found").hidden = false;
    $("err").hidden = true;
    btn.textContent = "Continue to sign in";
  } finally {
    btn.disabled = false;
  }
});

const q = new URLSearchParams(location.search);
if (q.get("view") === "starting") {
  $("start-title").textContent = "Starting EZPipeline";
  $("start-lede").textContent = q.get("engine") ? `It runs in a container on ${q.get("engine")}.` : "The server on this computer is starting.";
  if (q.get("engine")) containerSteps(q.get("engine"));
  show("starting");
  step("data");
} else if (q.get("view") === "add") {
  show("connect");
  $("url").focus();
} else {
  if (lost) {
    // Said plainly, with the choice it had still chosen; Restore from an export opens setup, restoring.
    const here = mac ? "this Mac" : "this computer";
    $("lost-title").textContent = `EZPipeline\u2019s data on ${here} is gone`;
    const where = document.createElement("span");
    where.className = "mono";
    where.textContent = lost.where ?? "";
    $("lost-text").replaceChildren(...(lost.runtime === "container"
      ? [`It ran in a container on ${lost.engine === "podman" ? "Podman" : "Docker"}, in the volume `, where, `, which is not there any more. Resetting ${lost.engine === "podman" ? "Podman\u2019s machine" : "Docker\u2019s disk"} removes it. Start a new one, or restore from an export to bring back what you had.`]
      : ["It ran natively, and its data folder, ", where, ", has no database any more. Start a new one, or restore from an export to bring back what you had."]));
    $("lost").hidden = false;
    $("choose-lede").hidden = true;
    $("import").className = "btn btn-secondary";
    $("import-ic").removeAttribute("hidden");   // an SVG has no .hidden
    $("import-text").textContent = "Restore from an export\u2026";
    runtime = lost.runtime === "container" ? "container" : "native";
    engine = lost.engine || null;
    look.done = true;
  }
  show("choose");
  render();
  void look();
}
