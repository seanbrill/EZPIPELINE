/**
 * What a command the server runs inherits from the server itself.
 *
 * A step, a terminal or a plugin installer is spawned with this process's
 * environment underneath anything more specific, so PATH, HOME, the Docker
 * socket, proxies and the like reach it. The server's OWN settings used to
 * ride along too:
 *
 *  - NODE_ENV. The release image sets it to production, so `npm ci` in a step
 *    quietly skipped devDependencies and the build after it failed; a server
 *    started in development made Vite build a development UI (a122e18).
 *  - JWT_SECRET, which signs every login, and EZP_DESKTOP_TOKEN: readable by
 *    any command any pipeline ran.
 *  - PORT, the server's own port, which a step that starts a server of its own
 *    would take for its own.
 *  - ANTHROPIC_*, the assistant's key, and SMTP_*, the mail server's password.
 *
 * Those stay with the server. A pipeline that wants NODE_ENV or PORT sets it in
 * its own variables, which are applied on top of this and still win.
 */

/** The server's settings, by name: what it reads (config, secret.ts, mail, logging) and what starts it. */
const OWN = new Set([
  "NODE_ENV",
  "PORT",
  "JWT_SECRET",
  "LOG_LEVEL",
  // The Docker setup's ports (.env, docker-compose.yml).
  "SERVER_PORT",
  "CLIENT_PORT",
  "VITE_SERVER_PORT",
  // The desktop app starts the server with Electron's own Node.
  "ELECTRON_RUN_AS_NODE",
  "CHOKIDAR_USEPOLLING",
  "CHOKIDAR_INTERVAL",
]);

/**
 * EZP_DATA_DIR, EZP_DESKTOP_TOKEN, EZP_SETUP_TOKEN…; ANTHROPIC_API_KEY and
 * ANTHROPIC_MODEL; SMTP_PASS and the rest of the mail settings.
 */
const OWN_PREFIXES = ["EZP_", "ANTHROPIC_", "SMTP_"];

export function isServerSetting(name: string): boolean {
  return OWN.has(name) || OWN_PREFIXES.some((p) => name.startsWith(p));
}

/** This process's environment without the server's own settings. */
export function inheritedEnv(env: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
  const out: NodeJS.ProcessEnv = {};
  for (const [k, v] of Object.entries(env)) if (!isServerSetting(k)) out[k] = v;
  return out;
}
