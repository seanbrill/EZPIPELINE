/**
 * What a personal API token may do, area by area (2.0.5, design sheet f177).
 *
 * 2.0.4 gave a token one of three levels and decided by HTTP method: a read
 * token could GET anything, a full one could call anything that was not on a
 * short deny list. That made "may this agent turn a watch on?" unanswerable
 * except as "full, so everything", and a route nobody listed was open by
 * default.
 *
 * Now every endpoint is in ENDPOINTS with the area it belongs to and whether
 * it sees or changes. A token holds a Grant: per area none (0), see (1) or
 * change (2); single-action areas are none or allow (2). A request is allowed
 * when its endpoint's area is granted at least what it needs. AN ENDPOINT THAT
 * IS NOT HERE IS REFUSED, and test/token-scopes.test.ts fails when a route is
 * added without an entry, so the catalog cannot drift from the code.
 *
 * The same catalog is what the MCP endpoint's api_reference lists, so an agent
 * sees exactly the endpoints its token may call.
 *
 * A token acts as its person: these checks come on top of theirs, never
 * instead. Never for any token: passwords, sign-in codes and tokens, setup,
 * the terminal and the assistant (they stream to the browser).
 */

export type AreaId =
  | "pipelines" | "runs" | "approvals" | "variables" | "secrets" | "files"
  | "automation" | "git_keys" | "bundles" | "account" | "instance" | "users";
export type Access = 0 | 1 | 2;
export type Grant = Record<AreaId, Access>;

export interface Area { id: AreaId; label: string; desc: string; kind: "see-change" | "allow"; section: "Pipelines" | "You" | "Admin"; short: string }

export const AREAS: Area[] = [
  { id: "pipelines", label: "Pipelines and groups", short: "Pipelines", desc: "YAML, steps, groups: make, move, rename, delete", kind: "see-change", section: "Pipelines" },
  { id: "runs", label: "Runs", short: "Runs", desc: "Runs, logs and webhooks; Change starts, stops, re-runs, rolls back, adds webhooks", kind: "see-change", section: "Pipelines" },
  { id: "approvals", label: "Approval gates", short: "Approvals", desc: "Let a run waiting at a gate carry on", kind: "allow", section: "Pipelines" },
  { id: "variables", label: "Variables", short: "Variables", desc: "Names and plain values; secrets show as hidden", kind: "see-change", section: "Pipelines" },
  { id: "secrets", label: "Secret values", short: "Secrets", desc: "Read what a secret variable holds", kind: "allow", section: "Pipelines" },
  { id: "files", label: "Files", short: "Files", desc: "Resources at the app, group and pipeline", kind: "see-change", section: "Pipelines" },
  { id: "automation", label: "Auto deploy and schedules", short: "Auto deploy", desc: "Watches and timers: add, turn on or off, remove", kind: "see-change", section: "Pipelines" },
  { id: "git_keys", label: "Git keys", short: "Git keys", desc: "Deploy keys; Change makes, tests, deletes", kind: "see-change", section: "Pipelines" },
  { id: "bundles", label: "Export and import", short: "Export", desc: "Bundles of pipelines, groups and their settings", kind: "allow", section: "Pipelines" },
  { id: "account", label: "Your account", short: "Account", desc: "Preferences, picture, signed-in devices", kind: "see-change", section: "You" },
  { id: "instance", label: "Instance", short: "Instance", desc: "Settings, mail, plugins, storage, health, audit, self-hosting", kind: "see-change", section: "Admin" },
  { id: "users", label: "Users and permissions", short: "Users", desc: "Add, change and remove people and what they may do", kind: "see-change", section: "Admin" },
];
export const AREA_IDS = AREAS.map((a) => a.id);
const ADMIN_AREAS: AreaId[] = AREAS.filter((a) => a.section === "Admin").map((a) => a.id);

const fill = (f: (a: Area) => Access): Grant => Object.fromEntries(AREAS.map((a) => [a.id, f(a)])) as Grant;
/** Nothing at all: what an area missing from a stored grant is. */
export const NO_GRANT: Grant = fill(() => 0);

export type PresetId = "read" | "run" | "full";
export const PRESETS: { id: PresetId; label: string; desc: string; grant: Grant }[] = [
  { id: "read", label: "Read only", desc: "See everything you can, change nothing", grant: fill((a) => (a.kind === "allow" ? 0 : 1)) },
  { id: "run", label: "Run pipelines", desc: "Read only, plus start, stop and re-run", grant: { ...fill((a) => (a.kind === "allow" ? 0 : 1)), runs: 2 } },
  { id: "full", label: "Everything you can do", desc: "Every area at its most", grant: fill(() => 2) },
];

/**
 * What a 2.0.4 token (a level and no grant) may do: what it could do then, as
 * near as areas say it, and never more. /users was closed to every level, so
 * Users stays none; Run could approve.
 */
export function legacyGrant(level: string): Grant {
  const read = { ...fill((a) => (a.kind === "allow" ? 0 : 1)), users: 0 as Access };
  if (level === "run") return { ...read, runs: 2, approvals: 2 };
  if (level === "full") return { ...fill(() => 2), users: 0 };
  return read;
}

/** A grant from a request body: every area present, each a valid value; admin areas none for non-admins. */
export function parseGrant(v: unknown, opts: { admin: boolean }): Grant {
  if (!v || typeof v !== "object") throw Object.assign(new Error("Say what it may do: a grant with every area."), { status: 400 });
  const g = {} as Grant;
  for (const a of AREAS) {
    const x = Number((v as Record<string, unknown>)[a.id] ?? 0);
    if (!(x === 0 || x === 1 || x === 2) || (a.kind === "allow" && x === 1)) throw Object.assign(new Error(`${a.label}: ${a.kind === "allow" ? "0 or 2" : "0, 1 or 2"}.`), { status: 400 });
    g[a.id] = (ADMIN_AREAS.includes(a.id) && !opts.admin ? 0 : x) as Access;
  }
  if (AREAS.every((a) => g[a.id] === 0)) throw Object.assign(new Error("It may do nothing: give it at least one area."), { status: 400 });
  return g;
}

/** The preset a grant is, if it is one, for the token's line in a list. */
export function presetOf(g: Grant, admin: boolean): PresetId | null {
  const same = (p: Grant) => AREAS.every((a) => (ADMIN_AREAS.includes(a.id) && !admin ? true : p[a.id] === g[a.id]));
  return PRESETS.find((p) => same(p.grant))?.id ?? null;
}

/* ── The endpoints ──────────────────────────────────────────────────────────
 * `area` is the area an endpoint belongs to and `need` what it takes (1 see,
 * 2 change). Three special areas: "always" (any token: who am I, the MCP
 * endpoint), "never" (no token, whatever it is granted) and "open" (needs no
 * sign-in at all, so a token is not looked at). Paths are under /api; :x is
 * one path segment. More specific paths come first where two could match. */

type Special = "always" | "never" | "open";
export interface Endpoint { method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE"; path: string; area: AreaId | Special; need: 1 | 2; desc: string; upload?: boolean }

const E = (method: Endpoint["method"], path: string, area: Endpoint["area"], need: 1 | 2, desc: string, upload = false): Endpoint => ({ method, path, area, need, desc, upload });

export const ENDPOINTS: Endpoint[] = [
  // Who and what
  E("GET", "/users/me", "always", 1, "Who this token acts as"),
  E("GET", "/check-auth", "always", 1, "Is this token valid"),
  E("POST", "/mcp", "always", 1, "This MCP endpoint"),
  E("GET", "/mcp", "always", 1, "This MCP endpoint (405: it is POST only)"),
  E("DELETE", "/mcp", "always", 1, "This MCP endpoint (405: it is POST only)"),

  // Pipelines and groups
  E("GET", "/targets", "pipelines", 1, "Every pipeline you may see: id, name, group, environment, steps, filePath, your permissions on it"),
  E("GET", "/config/files", "pipelines", 1, "The pipeline files and group folders"),
  E("GET", "/groups/summary", "pipelines", 1, "Each group: its counts, watches, and whether you may change it"),
  E("GET", "/templates", "pipelines", 1, "Pipeline templates to start from"),
  E("GET", "/environments", "pipelines", 1, "The environments: everywhere's with their colours and how many pipelines wear each, each group's own, and names no list has"),
  E("PUT", "/environments", "pipelines", 2, "Add an environment, or colour one for a group. Body {group?, name, color} (color: a palette name or #rrggbb)"),
  E("POST", "/environments/rename", "pipelines", 2, "Rename an environment here and in every pipeline that wears it. Body {group?, name, to}"),
  E("DELETE", "/environments", "pipelines", 2, "Take an environment out (only once no pipeline wears it; a group's colour goes back to the one above). Body {group?, name}"),
  E("GET", "/plugins", "pipelines", 1, "Plugins: the programs pipelines can use, and which are installed"),
  E("POST", "/config/content", "pipelines", 1, "A pipeline's YAML. Body {type:'yaml', path: <filePath from /targets>}"),
  E("POST", "/config/validate", "pipelines", 1, "Check YAML without saving it. Body {type:'yaml', content, path}"),
  E("GET", "/pipelines/:id/footprint", "pipelines", 1, "What deleting a pipeline would remove (runs, schedules, watches, files)"),
  E("GET", "/pipelines/:id/pending-commits", "pipelines", 1, "Commits on its branch since its last deploy"),
  E("GET", "/pipelines/:id/versions", "pipelines", 1, "Earlier saved versions of its YAML"),
  E("GET", "/pipelines/:id/versions/:file/download", "pipelines", 1, "One earlier version of its YAML"),
  E("POST", "/config/save", "pipelines", 2, "Save a pipeline's YAML (an earlier version is kept). Body {type:'yaml', path, content}"),
  E("POST", "/config/create-pipeline", "pipelines", 2, "A new pipeline. Body {group, name, template?, environment?} → {id}"),
  E("POST", "/config/copy-pipeline", "pipelines", 2, "Copy a pipeline. Body {sourceId, name, group, environment?}"),
  E("POST", "/config/create-folder", "pipelines", 2, "A new group. Body {type:'yaml', path}"),
  E("POST", "/config/rename-folder", "pipelines", 2, "Rename or move a group. Body {type:'yaml', oldPath, newPath}"),
  E("POST", "/config/delete-folder", "pipelines", 2, "Delete a group that holds no pipelines. Body {type:'yaml', path}"),
  E("POST", "/config/move", "pipelines", 2, "Move a pipeline's folder. Body {type:'yaml', currentPath, newPath} (paths under the pipelines folder, e.g. 'Group/Name')"),
  E("POST", "/config/upload", "pipelines", 2, "Upload a pipeline YAML file", true),
  E("DELETE", "/pipelines/:id/versions/:file", "pipelines", 2, "Delete an earlier version of its YAML"),
  E("DELETE", "/pipelines/:id", "pipelines", 2, "Delete a pipeline, its runs, schedules and watches"),

  // Runs
  E("GET", "/builds/history", "runs", 1, "Recent runs of every pipeline you may see, with their steps and why they failed"),
  E("GET", "/builds", "runs", 1, "Runs going now"),
  E("GET", "/builds/:id/logs", "runs", 1, "A run's log lines"),
  E("GET", "/builds/:id/substeps", "runs", 1, "A run's substeps and their outcomes"),
  E("GET", "/history/:pipeline", "runs", 1, "One pipeline's runs"),
  E("GET", "/pipelines/:id/rollback-plan", "runs", 1, "What rolling back to an earlier run would deploy"),
  E("POST", "/logs-stream/ticket", "runs", 1, "A one-use ticket for the live log stream"),
  E("POST", "/run-pipeline", "runs", 2, "Start a run. Body {target: <pipeline id>, fromStep?, confirmed?, branch?} → {buildId}"),
  E("POST", "/builds/:id/abort", "runs", 2, "Stop a run, or reject one waiting at a gate"),
  E("POST", "/builds/:id/action", "runs", 2, "Run a step's action button. Body {step}"),
  E("POST", "/builds/:id/rollback", "runs", 2, "Roll back to what this run deployed. Body {confirmed?}"),
  E("POST", "/pipelines/:id/rollback", "runs", 2, "Roll a pipeline back to an earlier version. Body {version, smartRollbackYaml?, confirmed?}"),
  E("DELETE", "/builds/history", "runs", 2, "Delete run history"),
  E("DELETE", "/builds/:id", "runs", 2, "Delete one run"),
  E("DELETE", "/history/:pipeline", "runs", 2, "Delete one pipeline's runs"),
  E("DELETE", "/clear-builds", "runs", 2, "Delete every finished run"),
  // Webhooks (2.3.0, f200): what a webhook hears is runs, so Runs it is. One a token makes is that token's, and goes when it is revoked.
  E("GET", "/me/webhooks", "runs", 1, "The webhooks this token made: where run events are posted, each with its last delivery; and the events"),
  E("GET", "/me/webhooks/:id/deliveries", "runs", 1, "A webhook's last 50 deliveries: event, run, answer, tries, next try"),
  E("POST", "/me/webhooks", "runs", 2, "Post run events to an address, signed. Body {url, events: ['run.finished','run.waiting_approval','run.started'], pipelines?: [ids]} → {webhook, secret} (the secret is shown once; X-EZP-Signature is sha256= and the HMAC-SHA256 of the body with it). It is this token's: revoking the token deletes it"),
  E("PATCH", "/me/webhooks/:id", "runs", 2, "Change a webhook. Body {url?, events?, pipelines? (null: every one you may see), enabled?, newSecret?: true} → {webhook, secret?}"),
  E("DELETE", "/me/webhooks/:id", "runs", 2, "Delete a webhook"),
  E("POST", "/me/webhooks/:id/test", "runs", 2, "Send a webhook a test now (event 'ping'), and what it answered"),
  E("POST", "/me/webhooks/:id/deliveries/:delivery/redeliver", "runs", 2, "Send a delivery again now, with the same id and body"),

  // Approval gates
  E("POST", "/builds/:id/approve", "approvals", 2, "Approve a run waiting at a gate, so it carries on"),

  // Variables
  E("GET", "/env", "variables", 1, "A pipeline's (?pipeline=<id>) or a group's (?group=<path>) variables, layer by layer; secrets hidden"),
  E("GET", "/global-env/keys", "variables", 1, "App-wide variable names"),
  E("GET", "/group-env/:group/keys", "variables", 1, "A group's variable names"),
  E("PUT", "/env", "variables", 2, "Set a variable. Body {layer:'global'|'group:<path>'|'pipeline:<id>', key, value, secret?, description?}"),
  E("PUT", "/env/description", "variables", 2, "Change only a variable's description; its value and secret mark stay as written, unread. Body {layer, key, description ('' or null removes it)}"),
  E("DELETE", "/env", "variables", 2, "Delete a variable. Body {layer, key}"),
  E("POST", "/global-env/set", "variables", 2, "Set an app-wide variable. Body {key, value}"),
  E("DELETE", "/global-env/:key", "variables", 2, "Delete an app-wide variable"),
  E("POST", "/group-env/:group/set", "variables", 2, "Set a group variable. Body {key, value}"),
  E("DELETE", "/group-env/:group/:key", "variables", 2, "Delete a group variable"),

  // Secret values
  E("POST", "/env/reveal", "secrets", 2, "A secret variable's value. Body {layer, key}"),
  E("GET", "/global-env/keys-with-values", "secrets", 2, "App-wide variables with their values, secrets included"),
  E("GET", "/group-env/:group/keys-with-values", "secrets", 2, "A group's variables with their values, secrets included"),

  // Files
  E("GET", "/resources", "files", 1, "Files at a layer. Query ?layer=global|group:<path>|pipeline:<id>"),
  E("GET", "/resources/file", "files", 1, "Download one file. Query ?layer=&path="),
  E("GET", "/config/resources", "files", 1, "A pipeline's files"),
  E("GET", "/config/global-resources", "files", 1, "App-wide files"),
  E("GET", "/config/group-resources/:group", "files", 1, "A group's files"),
  E("POST", "/resources", "files", 2, "Upload a file to a layer", true),
  E("DELETE", "/resources", "files", 2, "Delete a file. Body {layer, path}"),
  E("POST", "/config/global-resources/upload", "files", 2, "Upload an app-wide file", true),
  E("POST", "/config/group-resources/:group/upload", "files", 2, "Upload a group file", true),
  E("DELETE", "/config/resources", "files", 2, "Delete a pipeline file"),
  E("DELETE", "/config/global-resources/:name", "files", 2, "Delete an app-wide file"),
  E("DELETE", "/config/group-resources/:group/:name", "files", 2, "Delete a group file"),

  // Auto deploy and schedules
  E("GET", "/git-watches", "automation", 1, "Auto-deploy watches: pipeline, repo, branch, enabled, auto_approve, last check and error"),
  E("POST", "/git-watches/probe", "automation", 1, "Check a repository and branch can be reached. Body {repoUrl, branch, groupPath}"),
  E("POST", "/git-watches/branches", "automation", 1, "List a repository's branches. Body {repoUrl, groupPath}"),
  E("POST", "/git-watches", "automation", 2, "Watch a branch and deploy on push. Body {pipelineTarget, groupPath, repoUrl, branch, pollSeconds?, autoApprove?}"),
  E("PATCH", "/git-watches/:id", "automation", 2, "Turn a watch on or off, or change it. Body {enabled?, autoApprove?, pollSeconds?, branch?}"),
  E("DELETE", "/git-watches/:id", "automation", 2, "Remove a watch"),
  E("GET", "/schedules", "automation", 1, "Every schedule you may see"),
  E("GET", "/schedules/:pipeline", "automation", 1, "One pipeline's schedules"),
  E("POST", "/schedules", "automation", 2, "Run a pipeline on a timer. Body {pipelineTarget, cronExpression}"),
  E("PATCH", "/schedules/:id/toggle", "automation", 2, "Turn a schedule on or off. Body {enabled}"),
  E("DELETE", "/schedules/:id", "automation", 2, "Remove a schedule"),

  // Git keys
  E("GET", "/git-credentials/:group", "git_keys", 1, "A group's deploy keys (public halves only)"),
  E("POST", "/git-credentials/:group/:id/test", "git_keys", 1, "Test a key against a repository. Body {repoUrl?}"),
  E("POST", "/git-credentials/:group/generate", "git_keys", 2, "Make a new deploy key. Body {name}"),
  E("POST", "/git-credentials/:group", "git_keys", 2, "Add a key you have. Body {name, kind, secret}"),
  E("PUT", "/git-credentials/:group/:id", "git_keys", 2, "Rename a key or change what it is used for. Body {name?, useForReads?}"),
  E("DELETE", "/git-credentials/:group/:id", "git_keys", 2, "Delete a key"),

  // Export and import
  E("GET", "/data", "bundles", 2, "Exports and imports on this server"),
  E("GET", "/export/preview", "bundles", 2, "What an export would hold"),
  E("POST", "/export", "bundles", 2, "Make an export. Body {scope, include, passphrase?}"),
  E("GET", "/exports/:file", "bundles", 2, "Download an export"),
  E("DELETE", "/exports/:file", "bundles", 2, "Delete an export"),
  E("POST", "/import/inspect", "bundles", 2, "Upload a bundle to import", true),
  E("GET", "/import/:id", "bundles", 2, "An upload's contents"),
  E("POST", "/import/:id/unlock", "bundles", 2, "Unlock its secrets. Body {passphrase}"),
  E("POST", "/import/:id/plan", "bundles", 2, "What importing would do"),
  E("POST", "/import/:id/apply", "bundles", 2, "Import it"),

  // Your account
  E("GET", "/me/state", "account", 1, "Your saved preferences (stars, folds)"),
  E("GET", "/me/devices", "account", 1, "Devices signed in as you"),
  E("GET", "/settings/preferences", "account", 1, "Your preferences"),
  E("GET", "/onboarding", "account", 1, "The getting-started checklist"),
  E("GET", "/users/avatars", "account", 1, "Everyone's profile pictures"),
  E("PUT", "/me/state/:key", "account", 2, "Save a preference"),
  E("PUT", "/me/avatar", "account", 2, "Set your profile picture"),
  E("DELETE", "/me/avatar", "account", 2, "Remove your profile picture"),
  E("DELETE", "/me/devices/:id", "account", 2, "Sign a device out"),
  E("POST", "/settings/preferences", "account", 2, "Change your preferences"),

  // Instance (admin)
  E("GET", "/settings/general", "instance", 1, "Instance settings"),
  E("GET", "/settings/addresses", "instance", 1, "Where the instance answers"),
  E("GET", "/settings/mail", "instance", 1, "Mail settings (no password)"),
  E("GET", "/settings/mail/providers", "instance", 1, "Mail providers to choose from"),
  E("GET", "/system/health", "instance", 1, "Health: disk, memory, versions"),
  E("GET", "/system/storage", "instance", 1, "What uses storage, by kind"),
  E("GET", "/system/storage/runs-plan", "instance", 1, "What deleting old runs would free"),
  E("GET", "/admin/audit", "instance", 1, "The audit log"),
  E("GET", "/selfhost", "instance", 1, "Self-hosting drafts"),
  E("GET", "/selfhost/:id", "instance", 1, "A self-hosting draft"),
  E("GET", "/selfhost/:id/profiles", "instance", 1, "Cloud profiles a draft can use"),
  E("GET", "/selfhost/:id/review", "instance", 1, "A draft's review before deploying"),
  E("POST", "/selfhost/:id/estimate", "instance", 1, "What a draft's answers would cost"),
  // Runners (2.4.0, f201): computers that run pipelines for this server. Turning one on is the app's, signed in.
  E("GET", "/runners", "instance", 1, "The computers that run pipelines for this server (an admin sees all): online, what they are, which pipelines run there"),
  E("PATCH", "/runners/:id", "instance", 2, "Rename a computer, or turn it off. Body {name?, enabled?}"),
  E("DELETE", "/runners/:id", "instance", 2, "Forget a computer. Its pipelines' runs fail, saying why, until another place is chosen"),
  E("PUT", "/pipelines/:id/runner", "instance", 2, "Where a pipeline runs, admins only. Body {runnerId: a computer's id, or null for this server}"),
  E("PUT", "/settings/general", "instance", 2, "Change instance settings"),
  E("POST", "/settings/mail", "instance", 2, "Change mail settings"),
  E("POST", "/settings/mail/test", "instance", 2, "Send a test email"),
  E("POST", "/plugins/:id/install", "instance", 2, "Install a plugin"),
  E("DELETE", "/plugins/:id", "instance", 2, "Remove a plugin"),
  E("POST", "/system/storage/clean", "instance", 2, "Free storage. Body {action:'workspace'|'workspaces'|'runs'|…, …} (see /system/storage)"),
  E("POST", "/system/restart", "instance", 2, "Restart the server"),
  E("POST", "/system/reset", "instance", 2, "Reset the instance"),
  E("POST", "/selfhost", "instance", 2, "A new self-hosting draft"),
  E("PUT", "/selfhost/:id", "instance", 2, "Change a draft"),
  E("DELETE", "/selfhost/:id", "instance", 2, "Delete a draft"),
  E("POST", "/selfhost/:id/check", "instance", 2, "Check a draft's cloud access"),
  E("POST", "/selfhost/:id/bundle", "instance", 2, "Attach data to a draft", true),
  E("POST", "/selfhost/:id/deploy", "instance", 2, "Deploy a draft (real cloud resources)"),
  E("POST", "/selfhost/:id/finish", "instance", 2, "Finish a deploy"),
  E("POST", "/selfhost/:id/remove", "instance", 2, "Remove what a draft deployed"),

  // Users and permissions (admin)
  E("GET", "/users", "users", 1, "Everyone with an account"),
  E("GET", "/users/:id/permissions", "users", 1, "What someone may do"),
  E("POST", "/users", "users", 2, "Add a person"),
  E("PATCH", "/users/:id", "users", 2, "Change a person"),
  E("DELETE", "/users/:id", "users", 2, "Remove a person"),
  E("POST", "/users/:id/permissions", "users", 2, "Change what someone may do"),

  // Never through a token
  // Sign-in and checking it is you (2.2.0): a person, always (routes/signin.ts).
  E("GET", "/me/sign-in", "never", 1, "Your sign-in: app, passkeys, Touch ID"),
  E("POST", "/me/totp/start", "never", 2, "Add an authenticator app"),
  E("POST", "/me/totp/confirm", "never", 2, "Add an authenticator app"),
  E("POST", "/me/totp/recovery", "never", 2, "New recovery codes"),
  E("DELETE", "/me/totp", "never", 2, "Remove an authenticator app"),
  E("POST", "/me/passkeys/options", "never", 2, "Add a passkey"),
  E("POST", "/me/passkeys", "never", 2, "Add a passkey"),
  E("PATCH", "/me/passkeys/:id", "never", 2, "Rename a passkey"),
  E("DELETE", "/me/passkeys/:id", "never", 2, "Remove a passkey"),
  E("PUT", "/me/touch-id", "never", 2, "Touch ID in this app"),
  E("POST", "/verify/passkey/options", "never", 2, "Verify with a passkey"),
  E("POST", "/verify/touch-id/challenge", "never", 2, "Verify with Touch ID"),
  E("POST", "/verify/email", "never", 2, "Email yourself a code"),
  E("POST", "/builds/:id/answer", "never", 2, "Answer a gate: only a person"),
  E("POST", "/pipelines/:id/proof", "never", 2, "Verify before a run starts: only a person"),
  E("GET", "/me/tokens", "never", 2, "Your API tokens"),
  E("POST", "/me/tokens", "never", 2, "Make an API token"),
  E("PATCH", "/me/tokens/:id", "never", 2, "Change what a token may do"),
  E("DELETE", "/me/tokens/:id", "never", 2, "Revoke an API token"),
  E("GET", "/admin/api-tokens", "never", 2, "Everyone's API tokens"),
  E("DELETE", "/admin/api-tokens/:id", "never", 2, "Revoke anyone's API token"),
  E("GET", "/agent-tokens", "never", 2, "Legacy agent tokens"),
  E("DELETE", "/agent-tokens/:id", "never", 2, "Legacy agent tokens"),
  E("POST", "/change-password", "never", 2, "Your password"),
  E("POST", "/users/:id/password", "never", 2, "Someone's password"),
  E("DELETE", "/users/:id/totp", "never", 2, "Take someone's authenticator app off"),
  E("POST", "/auth/setup/email-challenge", "never", 2, "Sign-in codes"),
  E("POST", "/auth/setup/email-verify", "never", 2, "Sign-in codes"),
  E("PUT", "/setup/state", "never", 2, "First-run setup"),
  E("GET", "/terminal/check-access", "never", 2, "The terminal"),
  E("POST", "/terminal/create", "never", 2, "The terminal"),
  E("POST", "/terminal/input", "never", 2, "The terminal"),
  E("POST", "/terminal/kill", "never", 2, "The terminal"),
  E("GET", "/ai/status", "never", 2, "The assistant"),
  E("POST", "/ai/action", "never", 2, "The assistant"),

  // No sign-in at all (a token is not looked at)
  E("GET", "/agent/config", "open", 1, "Legacy agent API (its own tokens)"),
  E("POST", "/agent/config", "open", 1, "Legacy agent API (its own tokens)"),
  E("GET", "/auth/config", "open", 1, "Sign-in options"),
  E("POST", "/auth/mfa/resend", "open", 1, "Sign-in codes"),
  E("POST", "/auth/mfa/verify", "open", 1, "Sign-in codes"),
  E("POST", "/login", "open", 1, "Sign in"),
  E("POST", "/setup", "open", 1, "First-run setup"),
  E("GET", "/setup-status", "open", 1, "First-run setup"),
  E("GET", "/setup/state", "open", 1, "First-run setup"),
  E("GET", "/instance", "open", 1, "This instance's name and version"),
  E("GET", "/instance/probe", "open", 1, "Whether an address reaches this instance"),
  E("POST", "/login/second", "open", 1, "Sign in: the second step"),
  E("POST", "/login/second/email", "open", 1, "Sign in: email a code"),
  E("POST", "/login/passkey/options", "open", 1, "Sign in with a passkey"),
  E("POST", "/login/passkey", "open", 1, "Sign in with a passkey"),
  E("GET", "/login/touch-id", "open", 1, "Sign in with Touch ID, in the desktop app"),
  E("POST", "/login/touch-id/challenge", "open", 1, "Sign in with Touch ID, in the desktop app"),
  E("POST", "/login/touch-id", "open", 1, "Sign in with Touch ID, in the desktop app"),
  E("POST", "/desktop/vouch", "open", 1, "The desktop app: Touch ID passed"),
  E("GET", "/desktop/state", "open", 1, "The desktop app's state"),
  E("GET", "/desktop/inventory", "open", 1, "The desktop app's check of a moved copy"),
  E("POST", "/desktop/tls", "open", 1, "The desktop app's certificate for phones on the Wi-Fi"),
  E("POST", "/desktop/report", "open", 1, "The desktop app's Wi-Fi listener and update"),
  E("POST", "/runners", "never", 2, "Turn this computer on as a runner: the desktop app, signed in"),
  E("POST", "/runner/poll", "open", 1, "A runner asks for work, with its own secret"),
  E("POST", "/runner/ops/:id/output", "open", 1, "A runner sends a command's output, with its own secret"),
  E("POST", "/runner/ops/:id/done", "open", 1, "A runner says a command finished, with its own secret"),
  // Phones (2.1.0, f186): pairing and alerts are for a person, never a token.
  E("GET", "/phone/code/:code", "open", 1, "Whether a phone's sign-in code is still good"),
  E("GET", "/phone/manifest.webmanifest", "open", 1, "The Home Screen app for a phone's sign-in code"),
  E("POST", "/phone/redeem", "open", 1, "A phone signs in with its code"),
  E("POST", "/phone/act", "open", 1, "Approve, from a phone's alert (its own token)"),
  E("GET", "/phone", "never", 1, "Your phone (Settings)"),
  E("PUT", "/phone/lan", "never", 2, "Phones on the Wi-Fi reach this computer"),
  E("POST", "/phone/pair", "never", 2, "A code to sign a phone in"),
  E("POST", "/phone/refresh", "never", 2, "A phone's sign-in, renewed"),
  E("GET", "/phone/update", "never", 1, "This computer's update, for a phone"),
  E("POST", "/phone/update", "never", 2, "Update this computer, from a phone"),
  E("PUT", "/phone/:id/push", "never", 2, "Where a phone's alerts go"),
  E("POST", "/phone/:id/test", "never", 2, "A test alert to a phone"),
  E("PUT", "/phone/:id", "never", 2, "What a phone is alerted about"),
  E("DELETE", "/phone/:id", "never", 2, "Remove a phone"),
  E("GET", "/logs-stream", "open", 1, "The live log stream (takes a ticket)"),
  E("POST", "/selfhost/receive", "open", 1, "Receive a moved instance (takes its envelope)"),
  E("POST", "/selfhost/:id/move", "open", 1, "Move an instance (takes its envelope)"),
];

const compiled = ENDPOINTS.map((e) => ({
  e,
  re: new RegExp(`^/api${e.path.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/:[a-zA-Z]+/g, "[^/]+")}/?$`),
}));

/** The catalog entry for a request, or null when it is not one of ours. `path` is without the query. */
export function endpointFor(method: string, path: string): Endpoint | null {
  const m = method.toUpperCase() === "HEAD" ? "GET" : method.toUpperCase();
  return compiled.find((c) => c.e.method === m && c.re.test(path))?.e ?? null;
}

/** May a token holding this grant make this request? With why, when it may not. */
export function grantAllows(g: Grant, method: string, path: string): { ok: true } | { ok: false; why: string } {
  const e = endpointFor(method, path);
  if (!e) return { ok: false, why: "That endpoint is not open to API tokens." };
  if (e.area === "always" || e.area === "open") return { ok: true };
  if (e.area === "never") return { ok: false, why: "No token may do that: passwords, sign-in codes, tokens, setup, the terminal and the assistant need you, signed in." };
  if ((g[e.area] ?? 0) >= e.need) return { ok: true };
  const a = AREAS.find((x) => x.id === e.area)!;
  return { ok: false, why: `This token may not do that: it needs "${a.label}: ${a.kind === "allow" ? "allow" : e.need === 2 ? "change" : "see"}".` };
}

/** The endpoints a grant may call, for api_reference. */
export function endpointsFor(g: Grant): Endpoint[] {
  return ENDPOINTS.filter((e) => e.area !== "never" && e.area !== "open" && (e.area === "always" || (g[e.area] ?? 0) >= e.need));
}

export const allows = (g: Grant, area: AreaId, need: 1 | 2) => (g[area] ?? 0) >= need;
