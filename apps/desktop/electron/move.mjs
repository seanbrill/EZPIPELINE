// Moving "This computer" between natively and a container, with everything in it (2.1.0,
// design f184). The app does it, because only the app can stop one and start the other.
// Settings › Where it runs asks (ezp:move) and shows each step as it goes (ezp:move events).
//
//   idle      nothing running, nothing waiting (it waits; a person can stop them)
//   paused    this copy stops, so no schedule or auto deploy starts during the copy
//   copied    the data folder, as it is, into the container's volume (or back out of it),
//             copied by the release image itself; the session key stays in userData,
//             so the git keys and secrets still open
//   started   the other one, at the same address (the same port), so this window, its
//             sign-in and any link keep working
//   checked   it answers with the same counts: pipelines, runs, people, keys that open
//   opened    the window shows it
//   resumed   its schedules and auto deploys are on (they start with it)
//   old       this copy is kept (never running) or deleted, as chosen
//
// Any step that fails puts this copy back as it was: the new one is removed, the data
// folder restored, and this copy started again with its schedules on. Nothing here is
// deleted before the new one is checked.

import { execFile } from "node:child_process";
import { existsSync, mkdirSync, renameSync, rmSync } from "node:fs";
import { join } from "node:path";
import { containerNames, containerPlan, detectEngines, engineLabel, IMAGE_DATA, pullImage, startHint } from "./engines.mjs";
import { loginPath } from "./server.mjs";

const run = (bin, args, { path, timeout = 30 * 60_000 } = {}) => new Promise((resolve) => {
  execFile(bin, args, { timeout, maxBuffer: 8 << 20, env: { ...process.env, ...(path ? { PATH: path } : {}) } }, (err, out, errOut) => {
    resolve({ ok: !err, out: String(out ?? "").trim(), err: String(errOut || err?.message || "").trim() });
  });
});
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const gb = (kb) => (kb >= 1024 * 1024 ? `${(kb / 1024 / 1024).toFixed(1)} GB` : `${Math.max(1, Math.round(kb / 1024))} MB`);
const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const fail = (say, detail = "") => Object.assign(new Error(say + (detail ? `\n${detail}` : "")), { say, detail });

/** The steps, in order, as the wizard names them. */
export function moveSteps(to, keep) {
  return [
    ["idle", "Nothing running, nothing waiting"],
    ["paused", "Schedules and auto deploys paused"],
    ["copied", "Data copied"],
    ["started", to === "container" ? "Starting the container" : "Starting it natively"],
    ["checked", "Checking it"],
    ["opened", "Opening it in this window"],
    ["resumed", "Schedules and auto deploys back on"],
    ["old", keep ? "This copy stops, and is kept" : "This copy is deleted"],
  ].map(([id, label]) => ({ id, label, state: "todo", detail: null }));
}

/** Do two inventories (GET /desktop/inventory) agree? The words for the check, or why not. */
export function sameInventory(before, after) {
  const words = `${plural(after.pipelines, "pipeline")}, ${plural(after.runs, "run")}, ${plural(after.people, "person", "people")}${after.keys ? (after.keysOpen === after.keys ? ", keys open" : "") : ""}`;
  const off = [];
  for (const [k, name] of [["pipelines", "pipelines"], ["runs", "runs"], ["people", "people"], ["tokens", "API tokens"], ["keys", "git keys"]]) {
    if ((before[k] ?? 0) !== (after[k] ?? 0)) off.push(`${before[k] ?? 0} ${name} before, ${after[k] ?? 0} now`);
  }
  if ((after.keysOpen ?? 0) < (after.keys ?? 0)) off.push(`${after.keys - after.keysOpen} of ${plural(after.keys, "git key")} no longer open`);
  return { ok: off.length === 0, words, off };
}

/**
 * @param d.userData   the app's data folder
 * @param d.version    the app's version: the image it runs is this one's
 * @param d.config     () => desktop.json; d.saveConfig(patch)
 * @param d.current    () => the running server (server.mjs), or null
 * @param d.stop       () => stops it
 * @param d.start      ({ runtime, engine }) => starts that one (and makes it current)
 * @param d.open       (path) => the window shows the current one there
 * @param d.log        (text) => into the app's log
 * @param d.onChange   (state) => each time a step moves
 */
export function createMover(d) {
  let state = { phase: "idle" };
  const set = (patch) => { state = { ...state, ...patch }; d.onChange?.(state); };
  const step = (id, s, detail) => {
    set({ steps: state.steps.map((x) => (x.id === id ? { ...x, state: s, ...(detail !== undefined ? { detail } : {}) } : x)) });
  };
  const hostData = () => join(d.userData, "data");
  const ask = async (server, what) => {
    const r = await fetch(`${server.origin}/api/desktop/${what}`, { headers: { "x-ezp-desktop-token": server.token }, signal: AbortSignal.timeout(8000) });
    if (!r.ok) throw fail(`It did not answer ${what === "inventory" ? "with what it holds" : "with what it is doing"} (${r.status}).`);
    return r.json();
  };

  /** The engine to run (or that holds the data), ready; or why not. */
  async function engineFor(name, path) {
    const e = (await detectEngines(path)).find((x) => x.engine === name);
    if (!e) throw fail(`${engineLabel(name)} is not on this computer.`);
    if (!e.running) throw fail(`${e.label} is not running. ${startHint(e)}`);
    return e;
  }

  /** Is the image there, or can this engine pull it (public)? For the wizard's first screen. */
  async function checkImage(engine) {
    try {
      const path = await loginPath();
      const e = await engineFor(engine, path);
      const plan = containerPlan({ engine: e.engine, bin: e.bin, socket: e.socket, userData: d.userData, version: d.version });
      if ((await run(e.bin, ["image", "inspect", plan.image], { path, timeout: 15_000 })).ok) return { ok: true, image: plan.image, here: true };
      const m = await run(e.bin, ["manifest", "inspect", plan.image], { path, timeout: 30_000 });
      if (m.ok) return { ok: true, image: plan.image, here: false };
      const denied = /denied|unauthori[sz]ed|401|403/i.test(m.err);
      return { ok: false, image: plan.image, message: denied ? `${plan.image} is not public, so ${e.label} cannot pull it.` : /not found|unknown/i.test(m.err) ? `There is no ${plan.image} yet.` : `${e.label} could not reach the registry: ${m.err.split("\n")[0]}` };
    } catch (e) {
      return { ok: false, message: e.say ?? String(e?.message ?? e) };
    }
  }

  async function sizeOfFolder(dir, path) {
    const r = await run("du", ["-sk", dir], { path, timeout: 120_000 });
    return r.ok ? Number(r.out.split(/\s/)[0]) || 0 : 0;
  }

  /**
   * Move. opts: { to: "container"|"native", engine (for a container), keep: boolean }.
   * Resolves when it is done or put back; the state says which.
   */
  async function start(opts) {
    if (state.phase === "moving") return state;
    const cfg = d.config();
    const from = cfg.runtime === "container" ? "container" : "native";
    const to = opts?.to === "container" ? "container" : "native";
    const keep = opts?.keep !== false;
    if (from === to) return set({ phase: "failed", error: `It already runs ${to === "container" ? "in a container" : "natively"}.` });
    const engine = to === "container" ? opts?.engine : cfg.engine;
    set({ phase: "moving", from, to, engine, keep, startedAt: Date.now(), steps: moveSteps(to, keep), error: null, log: null });
    const old = d.current();
    const path = await loginPath();
    let e, plan, pulling = null, stopped = false, setAside = null;
    try {
      if (!old) throw fail("Nothing is running on this computer to move.");
      e = await engineFor(engine, path);
      plan = containerPlan({ engine: e.engine, bin: e.bin, socket: e.socket, userData: d.userData, version: d.version });
      // The image is needed either way (it copies the data): fetched while runs finish.
      pulling = pullImage(plan, { path, log: d.log, onProgress: (p) => step("started", state.steps.find((s) => s.id === "started").state, `${plan.image} · ${p.total ? `${Math.round((p.done * 100) / p.total)}%` : "downloading"}`) });
      pulling.catch(() => {});

      // 1. Nothing running, nothing waiting. It waits; it never stops a run itself.
      step("idle", "now");
      for (;;) {
        const s = await ask(old, "state");
        const busy = [...s.running, ...s.waiting];
        if (!busy.length) break;
        const r = busy[0];
        step("idle", "now", `Waiting for ${r.pipeline} #${r.number}${busy.length > 1 ? ` and ${busy.length - 1} more` : ""} to finish${s.waiting.length ? " (or for a person to approve or reject)" : ""}`);
        await sleep(3000);
      }
      const before = await ask(old, "inventory");
      step("idle", "done", null);

      // 2. This copy stops: nothing new starts while the data is copied.
      step("paused", "now");
      await d.stop();
      stopped = true;
      step("paused", "done", "This copy stopped, so nothing new starts");

      // 3. The data, as it is.
      step("copied", "now");
      await pulling;
      const vol = containerNames(d.userData).data;
      let kb = 0;
      if (to === "container") {
        // The volume is emptied first: a copy kept there before is older than this one.
        const r = await run(e.bin, ["run", "--rm", "--entrypoint", "sh", "-v", `${hostData()}:/from:ro`, "-v", `${vol}:/to`, plan.image, "-c", "set -e; find /to -mindepth 1 -delete; cp -a /from/. /to/; du -sk /to | cut -f1"], { path });
        if (!r.ok) throw fail(`${e.label} could not copy the data into its volume.`, r.err);
        kb = Number(r.out.split("\n").pop()) || 0;
        step("copied", "done", `${gb(kb)} into the volume ${vol}`);
      } else {
        // A copy kept here before is older: it is set aside, and deleted once this one is checked.
        if (existsSync(hostData())) { setAside = `${hostData()}.before-move-${Date.now()}`; renameSync(hostData(), setAside); }
        mkdirSync(hostData(), { recursive: true });
        const own = process.platform === "linux" && e.engine === "docker" && process.getuid ? `chown -R ${process.getuid()}:${process.getgid()} /to; ` : "";
        const r = await run(e.bin, ["run", "--rm", "--entrypoint", "sh", "-v", `${vol}:/from:ro`, "-v", `${hostData()}:/to`, plan.image, "-c", `set -e; cp -a /from/. /to/; ${own}du -sk /to | cut -f1`], { path });
        if (!r.ok) throw fail(`${e.label} could not copy the data out of its volume.`, r.err);
        kb = Number(r.out.split("\n").pop()) || 0;
        step("copied", "done", `${gb(kb)} into ${hostData()}`);
      }

      // 4. The other one, at the same address.
      step("started", "now");
      await d.start({ runtime: to, engine: to === "container" ? e.engine : cfg.engine });
      const now = d.current();
      step("started", "done", to === "container" ? `${plan.image} on ${e.label}` : "The server this app carries");

      // 5. The same counts, and the keys still open.
      step("checked", "now");
      const after = await ask(now, "inventory");
      const same = sameInventory(before, after);
      if (!same.ok) throw fail("The new copy does not hold everything this one did.", same.off.join("; "));
      step("checked", "done", same.words);

      // 6. This is the one now: remembered, and shown.
      d.saveConfig({ runtime: to, engine: to === "container" ? e.engine : cfg.engine ?? null });
      step("opened", "now");
      await d.open("/settings/where-it-runs");
      step("opened", "done", null);
      step("resumed", "now");
      step("resumed", "done", null);

      // 7. The old copy: kept (never running), or deleted now that the new one is checked.
      step("old", "now");
      const kept = (cfg.kept ?? []).filter((k) => k.runtime !== to && k.runtime !== from);
      if (setAside) rmSync(setAside, { recursive: true, force: true });
      if (keep) {
        const size = from === "native" ? await sizeOfFolder(hostData(), path) : kb;
        kept.push(from === "native"
          ? { runtime: "native", at: new Date().toISOString(), kb: size, where: hostData() }
          : { runtime: "container", engine: e.engine, label: e.label, at: new Date().toISOString(), kb: size, where: vol });
        step("old", "done", from === "native" ? `Kept in ${hostData()}` : `Kept in the volume ${vol}`);
      } else {
        await removeCopy(from === "native" ? { runtime: "native" } : { runtime: "container", engine: e.engine }, path);
        step("old", "done", from === "native" ? "Its data folder is deleted" : "Its volume is deleted");
      }
      d.saveConfig({ kept });
      set({ phase: "done", endedAt: Date.now() });
    } catch (err) {
      d.log(`[move] ${err?.stack ?? err}`);
      const at = state.steps?.find((s) => s.state === "now");
      if (at) step(at.id, "failed");
      // Put this copy back as it was.
      try {
        // The new one, even half started (it would try to start again by itself).
        if (stopped && d.current() && d.current() !== old) await d.stop();
        if (to === "native" && setAside) { rmSync(hostData(), { recursive: true, force: true }); renameSync(setAside, hostData()); }
        if (stopped) {
          d.saveConfig({ runtime: from, engine: cfg.engine ?? null });
          await d.start({ runtime: from, engine: cfg.engine });
          await d.open("/settings/where-it-runs");
        }
      } catch (back) {
        d.log(`[move] putting it back: ${back?.stack ?? back}`);
        set({ phase: "failed", error: `${err?.say ?? String(err?.message ?? err)} It could not start this copy again either: quit and open EZPipeline.`, log: String(back?.message ?? back) });
        return state;
      }
      set({ phase: "failed", error: err?.say ?? String(err?.message ?? err), log: err?.detail || null, putBack: stopped });
    }
    return state;
  }

  /** Delete a kept copy: its folder or its volume. Never the one that runs. */
  async function removeCopy(copy, path) {
    const cfg = d.config();
    const running = cfg.runtime === "container" ? "container" : "native";
    if (copy.runtime === running) throw fail("That is the copy that runs; it is not deleted.");
    if (copy.runtime === "native") { rmSync(hostData(), { recursive: true, force: true }); return; }
    const e = await engineFor(copy.engine, path ?? await loginPath());
    const n = containerNames(d.userData);
    const r = await run(e.bin, ["volume", "rm", "-f", n.data, n.azure, n.docker], { path, timeout: 60_000 });
    if (!r.ok && !/no such volume/i.test(r.err)) throw fail(`${e.label} could not delete the volume.`, r.err);
  }

  return {
    get state() { return state; },
    start,
    checkImage,
    /** Settings › Where it runs: Delete on a kept copy. */
    async deleteKept(runtime) {
      const cfg = d.config();
      const copy = (cfg.kept ?? []).find((k) => k.runtime === runtime);
      if (!copy) return { ok: false, message: "There is no such copy." };
      try {
        await removeCopy(copy);
        d.saveConfig({ kept: (cfg.kept ?? []).filter((k) => k !== copy) });
        return { ok: true };
      } catch (e) { return { ok: false, message: e.say ?? String(e?.message ?? e) }; }
    },
    /** Forget a finished or failed move (the wizard was closed). */
    clear() { if (state.phase !== "moving") set({ phase: "idle", steps: null, error: null }); },
  };
}

export { IMAGE_DATA };
