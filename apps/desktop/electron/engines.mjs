// Running "This computer" in a container (2.1.0, design f183): the release image on Docker or
// Podman, instead of the server this app carries. Steps then run in Linux with git, psql,
// timeout and the Docker CLI there, as on a server; image builds use this computer's engine
// through its socket. server.mjs runs and watches it, as it does the native server.
//
//   detectEngines(path)   docker and podman: found, version, and whether they answer now
//   containerPlan(...)    the image, names and mounts for one app's data (userData)
//   pullImage(...)        pull the image if this engine does not have it, saying how far
//
// The data is in a volume named for this app's data folder, so a development copy of the
// app and an installed one never share one. The session key (userData/session-key) is the
// same one the native server uses: it signs logins and encrypts the stored git credentials,
// so data moved between the two still opens.

import { execFile, spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { accessSync, constants } from "node:fs";
import { delimiter, join } from "node:path";

export const IMAGE = "api.filefreak.io/ezpipeline/ezpipeline";
/** Where the image keeps its data, and the port it listens on inside (Dockerfile). */
export const IMAGE_DATA = "/app/apps/server/data";
export const IMAGE_PORT = 5000;

const ENGINES = ["docker", "podman"];
const LABEL = { docker: "Docker", podman: "Podman" };
export const engineLabel = (e) => LABEL[e] ?? e;

/** The engine's program, looked up on the login shell's PATH (an app opened from the Dock has a short one). */
export function findBin(name, path = process.env.PATH ?? "") {
  const extra = process.platform === "darwin" ? ["/usr/local/bin", "/opt/homebrew/bin", "/opt/podman/bin", "/Applications/Docker.app/Contents/Resources/bin"] : [];
  for (const dir of [...String(path).split(delimiter), ...extra].filter(Boolean)) {
    const p = join(dir, process.platform === "win32" ? `${name}.exe` : name);
    try { accessSync(p, constants.X_OK); return p; } catch { /* not here */ }
  }
  return null;
}

const run = (bin, args, { path, timeout = 10_000 } = {}) => new Promise((resolve) => {
  execFile(bin, args, { timeout, env: { ...process.env, ...(path ? { PATH: path } : {}) }, maxBuffer: 1 << 20 }, (err, out, errOut) => {
    resolve({ ok: !err, out: String(out ?? "").trim(), err: String(errOut ?? err?.message ?? "").trim() });
  });
});

/**
 * Docker and Podman on this computer: { engine, label, bin, version, running, note, socket }.
 * running: Docker's daemon answers; Podman's machine (on a Mac or Windows) is up.
 * socket: the engine's API socket as a container sees it, for image builds inside.
 */
export async function detectEngines(path) {
  const found = await Promise.all(ENGINES.map(async (engine) => {
    const bin = findBin(engine, path);
    if (!bin) return null;
    if (engine === "docker") {
      const server = await run(bin, ["version", "--format", "{{.Server.Version}}"], { path });
      const client = server.ok ? null : await run(bin, ["--version"], { path });
      const version = server.ok ? server.out : /version ([\d.]+)/i.exec(client?.out ?? "")?.[1] ?? null;
      return { engine, label: LABEL[engine], bin, version, running: server.ok && !!server.out, note: server.ok ? "running" : "not running", socket: "/var/run/docker.sock" };
    }
    const client = await run(bin, ["version", "--format", "{{.Client.Version}}"], { path });
    const info = await run(bin, ["info", "--format", "{{.Host.RemoteSocket.Path}}"], { path, timeout: 15_000 });
    const machine = process.platform !== "linux";
    const socket = info.ok ? info.out.replace(/^unix:\/\//, "") : null;
    return {
      engine, label: LABEL[engine], bin, version: client.ok ? client.out.split("\n")[0] : null, running: info.ok,
      note: info.ok ? (machine ? "machine running" : "running") : machine ? "machine not running" : "not running", socket,
    };
  }));
  return found.filter(Boolean);
}

/** Whether the engine has this volume: true, false, or null when it cannot say. */
export async function hasVolume(bin, volume, path) {
  const r = await run(bin, ["volume", "inspect", volume], { path });
  if (r.ok) return true;
  return /no such volume|no volume with|not found/i.test(r.err) ? false : null;
}

/**
 * What this computer had, when it is gone: it was set up and started before (config.started),
 * but its data is not there any more, as after a reset of Docker's disk or a deleted volume or
 * folder. Starting then would make a new, empty EZPipeline without a word, so the first-launch
 * page asks instead (main.mjs). Null when the data is there, or when it cannot be told (the
 * engine is not running: starting says that, in its own words).
 *   { runtime: "container", engine, label, where: volume }  or  { runtime: "native", where: folder }
 */
export async function localLost({ config, userData, path, engines = [], volumeThere = hasVolume, fileThere }) {
  if (!config?.started) return null;
  if (config.runtime !== "container") {
    const dir = join(userData, "data");
    return fileThere(join(dir, "app.db")) ? null : { runtime: "native", where: dir };
  }
  const e = engines.find((x) => x.engine === config.engine);
  if (!e?.running) return null;
  const { data } = containerNames(userData);
  return (await volumeThere(e.bin, data, path)) === false ? { runtime: "container", engine: e.engine, label: e.label, where: data } : null;
}

/** What a stopped engine needs, in words. */
export function startHint(e) {
  if (e.engine === "docker") return process.platform === "linux" ? "Start Docker (systemctl start docker)." : "Start Docker Desktop.";
  return process.platform === "linux" ? "Start Podman's service." : "Start the Podman machine (podman machine start, or Podman Desktop).";
}

/** The names this app's container and volumes have on the engine: one set per data folder. */
export function containerNames(userData) {
  const id = createHash("sha256").update(String(userData)).digest("hex").slice(0, 8);
  const name = `ezpipeline-desktop-${id}`;
  return { name, data: `${name}-data`, azure: `${name}-azure`, docker: `${name}-docker`, label: `io.ezpipeline.desktop=${id}` };
}

/**
 * How server.mjs runs the image: `<bin> run` with these arguments. Values that are secret
 * (the session key, the desktop token) are passed by name (-e NAME) from the command's own
 * environment, so they are never on a command line another program could read.
 */
export function containerPlan({ engine, bin, socket, userData, version, image = process.env.EZP_IMAGE || `${IMAGE}:${version}` }) {
  const n = containerNames(userData);
  const env = ["NODE_ENV", "PORT", "EZP_DESKTOP_TOKEN", "EZP_SUPERVISED", "JWT_SECRET"];
  const runArgs = (port) => [
    "run", "--rm", "--name", n.name, "--label", n.label,
    "-p", `127.0.0.1:${port}:${IMAGE_PORT}`,
    ...env.flatMap((k) => ["-e", k]),
    "-v", `${n.data}:${IMAGE_DATA}`,
    "-v", `${n.azure}:/root/.azure`,
    "-v", `${n.docker}:/root/.docker`,
    ...(socket ? ["-v", `${socket}:/var/run/docker.sock`] : []),
    image,
  ];
  return { engine, label: LABEL[engine], bin, image, ...n, runArgs, env: { NODE_ENV: "production", PORT: String(IMAGE_PORT), EZP_SUPERVISED: "1" } };
}

/** The image is here, or pulled. onProgress({ done, total, text }) as layers arrive. */
export async function pullImage(plan, { path, log = () => {}, onProgress = () => {} } = {}) {
  if ((await run(plan.bin, ["image", "inspect", plan.image], { path })).ok) return { pulled: false };
  onProgress({ done: 0, total: 0, text: `Downloading ${plan.image}` });
  return new Promise((resolve, reject) => {
    const c = spawn(plan.bin, ["pull", plan.image], { env: { ...process.env, PATH: path ?? process.env.PATH } });
    const layers = new Map();
    let tail = "";
    const read = (d) => {
      const s = String(d);
      tail = (tail + s).slice(-4000);
      log(s);
      for (const line of s.split(/\r?\n/)) {
        // Docker: "<id>: Pulling fs layer" … "<id>: Pull complete" | "Already exists".
        const dk = /^([0-9a-f]{12}): (.+)$/.exec(line.trim());
        if (dk) layers.set(dk[1], /complete|already exists/i.test(dk[2]) || layers.get(dk[1]) === true);
        // Podman: "Copying blob sha256:<id>" as each starts (with no terminal, nothing as it
        // ends), "skipped: already exists", then "Copying config" once they are all in.
        const pm = /^Copying blob (?:sha256:)?([0-9a-f]{12})[0-9a-f]*\s*(.*)$/.exec(line.trim());
        if (pm) layers.set(pm[1], /done|skipped|already exists/i.test(pm[2]) || layers.get(pm[1]) === true);
        if (/^(Copying config|Writing manifest)/.test(line.trim())) for (const k of layers.keys()) layers.set(k, true);
      }
      const done = [...layers.values()].filter(Boolean).length;
      onProgress({ done, total: layers.size, text: layers.size ? `Downloading the image: ${done} of ${layers.size} parts` : `Downloading ${plan.image}` });
    };
    c.stdout.on("data", read);
    c.stderr.on("data", read);
    c.on("error", reject);
    c.on("exit", (code) => {
      if (code === 0) {
        onProgress({ done: layers.size, total: layers.size, text: "Image downloaded" });
        return resolve({ pulled: true });
      }
      const denied = /denied|unauthorized|401|403/i.test(tail);
      const missing = /manifest unknown|not found/i.test(tail);
      reject(Object.assign(new Error(`${plan.label} could not pull ${plan.image} (${code})\n${tail}`), {
        say: denied ? `${plan.image} is not public, so ${plan.label} cannot download it. Run natively, or try again once it is.`
          : missing ? `There is no ${plan.image}. The image for this version may still be going up: try again in a few minutes, or run natively.`
            : `${plan.label} could not download ${plan.image}. Check the connection, then try again.`,
      }));
    });
  });
}

/** Stop and remove this app's container if one was left running (the app quit hard). */
export const removeContainer = (plan, path) => run(plan.bin, ["rm", "-f", plan.name], { path, timeout: 40_000 });
/** Ask the engine to stop it: SIGTERM, then 25 s for the database to close. */
export const stopContainer = (plan, path) => run(plan.bin, ["stop", "-t", "25", plan.name], { path, timeout: 40_000 });
