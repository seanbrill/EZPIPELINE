// Connections (2.1.0, design f185): this computer and the servers you have signed in to.
// The window shows one at a time; switching keeps each signed in (each origin has its own
// storage), and this computer's server keeps running behind unless told not to.
//
// Kept in desktop.json beside the rest:
//   local      this computer is set up (it has a runtime)
//   servers    [{ url, label? , name?, version?, lastSeen? }]   servers, in the order shown
//   order      ["local", url, …]                                 the order, when changed
//   current    "local" | url                                     what the window shows
//   launch     "last" | "local" | url                            what opens at launch
//   keepLocal  false to stop this computer's server while another is shown
//
// 2.0's desktop.json had { mode: "local" | "remote", url }: read as one connection.

/** The connections, from desktop.json (2.0's shape included). Pure: nothing is written. */
export function normalize(config = {}) {
  const local = config.local ?? (config.mode === "local" || !!config.runtime || !!config.started);
  const servers = Array.isArray(config.servers)
    ? config.servers.filter((s) => s && typeof s.url === "string")
    : config.mode === "remote" && config.url ? [{ url: config.url }] : [];
  const current = config.current !== undefined ? config.current : config.mode === "remote" ? config.url ?? null : config.mode === "local" ? "local" : null;
  const ids = [...(local ? ["local"] : []), ...servers.map((s) => s.url)];
  const order = [...(config.order ?? []).filter((id) => ids.includes(id)), ...ids.filter((id) => !(config.order ?? []).includes(id))];
  return {
    local, servers, order,
    current: current === "local" ? (local ? "local" : null) : servers.some((s) => s.url === current) ? current : null,
    launch: config.launch ?? "last",
    keepLocal: config.keepLocal !== false,
  };
}

/** What opens at launch: the one chosen, else the last shown, else the first there is; null for the first launch. */
export function launchTarget(c) {
  const has = (id) => (id === "local" ? c.local : c.servers.some((s) => s.url === id));
  if (c.launch !== "last" && has(c.launch)) return c.launch;
  if (c.current && has(c.current)) return c.current;
  return c.order[0] ?? null;
}

/** A server's address as people say it: the host, without https://. */
export const hostOf = (url) => { try { return new URL(url).host; } catch { return String(url); } };

/** What the menu and the tag call a connection. */
export function labelOf(c, id) {
  if (id === "local") return "This computer";
  const s = c.servers.find((x) => x.url === id);
  return s?.label || s?.name || hostOf(id);
}

/** desktop.json's fields for these connections, with 2.0's mode and url kept in step (an older app still opens). */
export function toConfig(c) {
  return {
    local: c.local, servers: c.servers, order: c.order, current: c.current, launch: c.launch, keepLocal: c.keepLocal,
    mode: c.current === "local" ? "local" : c.current ? "remote" : null,
    url: c.current && c.current !== "local" ? c.current : null,
  };
}

/** Add a server (probed first), or refresh what is known of one already there. */
export function withServer(c, s) {
  const servers = c.servers.some((x) => x.url === s.url)
    ? c.servers.map((x) => (x.url === s.url ? { ...x, ...s } : x))
    : [...c.servers, s];
  return { ...c, servers, order: c.order.includes(s.url) ? c.order : [...c.order, s.url] };
}

/** Forget a server: its entry, its place, and (main.mjs) its sign-in. Never this computer here. */
export function withoutServer(c, url) {
  const servers = c.servers.filter((x) => x.url !== url);
  const order = c.order.filter((id) => id !== url);
  const current = c.current === url ? (order[0] ?? null) : c.current;
  const launch = c.launch === url ? "last" : c.launch;
  return { ...c, servers, order, current, launch };
}
