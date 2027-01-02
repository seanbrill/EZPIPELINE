# API reference

Every HTTP route the server registers, grouped by what it is for.

This page was rebuilt by reading `apps/server/src/routes/` and then calling
the server. Where a previous version described an endpoint that does not
exist, it has been removed rather than left in place. Those removals are
listed at the bottom under [Endpoints that never existed](#endpoints-that-never-existed),
because a doc that confidently describes a missing route is worse than no doc
at all: you write a client against it and get a 404 you cannot explain.

---

## Base URL

| Where | URL |
|---|---|
| Development | `http://localhost:5001/api` |
| Production | `https://your-domain.com/api` |

The client does not proxy. In development the browser calls the server on
port 5001 directly and the server allows it with permissive CORS. There is no
Vite proxy configured, despite what older pages said. See
[Architecture](architecture.md#how-the-client-reaches-the-server).

---

## The two authentication schemes

Most routes take a **user JWT**:

```
Authorization: Bearer <token from POST /api/login>
```

Scripts, CI and agents use a **personal API token** in the same header,
`Authorization: Bearer ezp_...`, made in Settings › Tokens & agents (New API token,
or Connect an agent). It acts as the person who made it, limited further by what it was
granted, area by area:

| Area | See | Change / Allow |
|---|---|---|
| `pipelines` | pipelines, YAML, groups, versions | save YAML, make, copy, move, rename, delete |
| `runs` | runs, logs, substeps | start, stop, re-run, roll back, delete history |
| `approvals` | | approve a run waiting at a gate |
| `variables` | names and plain values (secrets hidden) | set and delete |
| `secrets` | | reveal secret values |
| `files` | list and download | upload and delete |
| `automation` | watches and schedules | add, turn on or off, change, remove |
| `git_keys` | public keys, test | make, add, change, delete |
| `bundles` | | export and import |
| `account` | your preferences, devices | change them, your picture |
| `instance` (admins) | settings, health, storage, audit, self-hosting | change them, plugins, restart |
| `users` (admins) | people and their permissions | add, change, remove |

A grant is `{ area: 0 | 1 | 2 }` (none, see, change; `approvals`, `secrets`
and `bundles` take 0 or 2). Every endpoint is listed with its area in
`apps/server/src/services/tokenScopes.ts`, and an endpoint that is not listed
is refused. No token may reach passwords, sign-in codes, tokens, setup, the
terminal or the assistant. A refusal is
`403 {"error":"token_not_allowed","message":"This token may not do that: it needs \"Runs: change\"."}`.

| Method | Path | |
|---|---|---|
| GET | `/api/me/tokens` | your tokens with their grants, plus the areas and presets |
| POST | `/api/me/tokens` | `{name, grant, days\|null}` → the token, shown once. `{level: read\|run\|full}` still works |
| PATCH | `/api/me/tokens/:id` | `{grant}`: change what it may do; the token stays the same |
| DELETE | `/api/me/tokens/:id` | revoke |

These need you signed in: a token cannot manage tokens. Tokens made before
2.0.5 keep what their level allowed: read sees, run also starts, stops and
approves runs, full changes everything but people.

The routes under `/api/agent` take an **agent token** instead: an older,
separate credential for scripts, no longer made since 2.2 (the ones made before
keep working until revoked). A user JWT will not open them and an agent token will not open
anything else. See [Agent API](#agent-api).

### Errors

Every error is JSON with a non-2xx status.

| Situation | Status | Body |
|---|---|---|
| No token | 401 | `{"error":"not_signed_in","message":"Sign in first."}` |
| Expired or bad token, or the account was deleted | 401 | `{"error":"session_expired","message":"..."}` |
| Signed in, but not allowed | 403 | `{"error":"...","message":"..."}` or `{"error":"Sentence"}` |
| Unknown path under `/api` | 404 | `{"error":"not_found","message":"There is no GET /api/nope."}` |
| A handler rejected the request | 4xx / 5xx | see below |

Newer routes answer `{"error":"snake_case_code","message":"A sentence."}`:
branch on `error`, show `message`. Older routes put the sentence in `error`
and send no `message`. A client that shows `message` when there is one and
`error` otherwise reads both, which is what the app does.

A 401 always means "sign in again". The app signs out and shows the sign-in
page when it gets one.

---

## Authentication and setup

| Method | Path | Auth | Notes |
|---|---|---|---|
| GET | `/api/setup-status` | none | `{"initialized": true/false}` |
| GET | `/api/auth/config` | none | `{"required": bool, "mfaEnforced": bool}` |
| POST | `/api/setup` | none, first user only | Creates the primary admin |
| POST | `/api/login` | none | Four possible response shapes, below |
| GET | `/api/check-auth` | JWT | |
| POST | `/api/change-password` | JWT | Own password only |
| POST | `/api/auth/setup/email-challenge` | JWT | Sends a code to a new address |
| POST | `/api/auth/setup/email-verify` | JWT | Confirms it |
| POST | `/api/auth/mfa/verify` | none | Completes a login challenge |
| POST | `/api/auth/mfa/resend` | none | New code for a pending challenge |

### POST /api/setup

Works only while the `users` table is empty. The user it creates is the
**primary admin**, which is a stronger thing than an admin: nobody, including
other admins, can delete or demote them.

```json
{ "username": "admin", "password": "secret", "email": "you@example.com" }
```

`email` is optional here but becomes required later if MFA enforcement is
switched on. Responds `{"token", "username", "isAdmin"}` and logs you
straight in.

### POST /api/login

Send `{"username", "password"}`, optionally `deviceToken` for a remembered
device. What comes back depends on the system MFA setting and the user's own.

| Response contains | Meaning | What to do |
|---|---|---|
| `token` | Normal login | Store the token |
| `mfaRequired: true` | A code was emailed | Collect it, `POST /api/auth/mfa/verify` |
| `mfaSetupRequired: true` | MFA enforced, user has an email, not yet enrolled | Walk them through setup |
| `emailSetupRequired: true` | MFA enforced, user has no email | The token supplied is **restricted** |

That last token is scoped `setup-email` and the middleware rejects it on every
path except `/auth/setup/...`. It is a one-hour token whose only purpose is
letting someone attach an email address so they can then receive codes.

Ten wrong passwords for one account, or thirty from one address, within 15
minutes, and sign-in answers `429 too_many_attempts` with a `Retry-After`
header until the oldest of them is 15 minutes old. A right password clears the
account's count. An unknown username takes as long to refuse as a wrong
password.

Tokens are HS256 and last 24 hours, or 30 days with `"remember": true`. There
is no refresh. The signing secret is `JWT_SECRET`; outside development the
server will not start without one of at least 32 characters. See
[Configuration](configuration.md#jwt_secret).

---

## Users

| Method | Path | Who can call it |
|---|---|---|
| GET | `/api/users` | any logged-in user; the full list for admins and user managers |
| GET | `/api/users/me` | self |
| POST | `/api/users` | admin or `can_manage_users` |
| PATCH | `/api/users/:id` | admin, or self for own fields |
| DELETE | `/api/users/:id` | admin, not self, not the primary admin |
| GET | `/api/users/avatars` | any logged-in user: `{"avatars": {"<username>": "data:image/..."}}`, people with a picture only |
| PUT | `/api/me/avatar` | self. Body `{"dataUrl": "data:image/png;base64,..."}`: PNG, JPEG or WebP, 64 KB at most |
| DELETE | `/api/me/avatar` | self. Back to initials |

`GET /api/users` gives an admin or user manager everyone's account:

```json
{"users":[{"id":1,"username":"admin","email":"...","displayName":"Admin",
 "createdAt":"2026-01-12 20:17:48","isAdmin":true,"isPrimaryAdmin":true,
 "canManageUsers":false,"mfaEnabled":false,"lastSignIn":"2026-11-16 09:12:03"}]}
```

Anyone else gets `id`, `username` and `displayName` only, which is what a
picker needs; no email addresses.

`POST /api/users` takes `username` (2 to 40 letters, digits, dots, dashes or
underscores), `password` (12 characters or more), and optionally `email`,
`displayName`, and `isAdmin` and `canManageUsers` (both only from an admin).
It answers `{"message":"User created","id":7}`.

`GET /api/check-auth` returns the decoded JWT merged with the database row, so
the `user` object carries both shapes at once plus the JWT's own timestamps:

```json
{"status":"ok","user":{"username":"Admin","id":1,"isAdmin":true,"canManageUsers":false,
 "iat":1788239297,"exp":1788239897,"is_admin":1,"is_primary_admin":1,
 "can_manage_users":0,"display_name":"Admin","isPrimaryAdmin":true}}
```

Read the camelCase keys. The snake_case ones are the raw row and are not a
stable contract.

---

## Permissions

| Method | Path | Who can call it |
|---|---|---|
| GET | `/api/users/:id/permissions` | self, admins and user managers |
| POST | `/api/users/:id/permissions` | admin, and not against the primary admin |

The write is a **full replacement**, not a grant. The handler deletes every
row for that user and re-inserts what you send, so to revoke one pipeline you
resend the list without it. There is no delete endpoint, and there is no
"access level". The model is seven independent booleans per target:

```json
{ "permissions": [
    { "target": "pipeline:2b5d8f3e-...", "canView": true, "canRun": true,
      "canEditYaml": false, "canEditEnv": false, "canViewResources": false,
      "canUseClaude": false, "canUseTerminal": false }
] }
```

`target` is matched case-insensitively against both `pipeline:<id>` and the
bare id, and a target of `*` acts as a wildcard fallback. Two special targets
are not pipelines at all: `global-env` gates the global environment routes,
and terminal access is only ever checked against `*`.

See [Permissions](permissions.md) for what each flag actually gates.

---

## Pipelines and builds

| Method | Path | Notes |
|---|---|---|
| GET | `/api/targets` | Filtered and sanitised per user |
| POST | `/api/run-pipeline` | Body `{"target": "<id or appName>"}` |
| GET | `/api/pipelines/:id/footprint` | What deleting it removes: `runs`, `live`, `schedules`, ... Needs `editYaml` |
| DELETE | `/api/pipelines/:id` | Body `{"confirm": "<its appName>"}`. Removes its folder, runs, schedules and watches. 409 while a run is going. Needs `editYaml` |
| GET | `/api/builds` | Currently tracked builds, filtered |
| GET | `/api/builds/history` | Returns `{"history": [...]}` |
| GET | `/api/history/:pipeline` | Returns `{"builds": [...]}`, `all` for everything |
| DELETE | `/api/history/:pipeline` | Needs write access to the pipeline |
| GET | `/api/builds/:id/logs` | Needs `view` on the build's pipeline |
| DELETE | `/api/builds/:id` | Admins only |
| POST | `/api/builds/:id/abort` | Needs `run` on the build's pipeline |
| POST | `/api/builds/:id/approve` | Releases an `approval` step. Needs `run`, and works once |
| POST | `/api/builds/:id/rollback` | Starts a new run deploying that run's images. Needs `run` |
| DELETE | `/api/clear-builds` | Admins only. Empty 200 body |
| POST | `/api/logs-stream/ticket` | A one-time ticket for the stream |
| GET | `/api/logs-stream` | SSE, see below |

The two history routes disagree on their envelope key. `/api/builds/history`
gives you `{"history": [...]}` and `/api/history/:pipeline` gives you
`{"builds": [...]}`. Both hold the same entry shape:

```json
{"id":"28a57fd8-...","buildNumber":3,"pipelineName":"FileFreak.io UI Client Production",
 "pipelineId":"8f7c3a2b-...","group":"FileFreak/Client","status":"success",
 "startTime":"2026-02-18T21:35:57.457Z","endTime":"2026-02-18T21:36:34.333Z",
 "duration":36419,"triggeredBy":"manual","activeStep":"Done","steps":[...]}
```

### GET /api/targets

Returns pipelines the caller can view, each with a computed `permissions`
object. For a non-admin without `editYaml`, the handler strips `steps`,
`kubernetes` and `filePath` from the object before sending it, so the shell
commands never reach a browser that is not allowed to edit them. This is the
sanitisation [Permissions](permissions.md) describes.

### POST /api/run-pipeline

Permitted if the caller has either legacy write access or the `run` flag.
Responds immediately with `{"message", "buildId"}`; the build itself runs
detached, once.

A pipeline with `requireConfirmation: true` is refused with
`409 {"error":"confirmation_required"}` unless the body carries
`"confirmed": true`. The app sends it after the person confirms; a script
calling the API has to send it on purpose. The two rollback routes follow the
same rule.

A pipeline whose `safety:` says only a person starts it is refused first, with
`403 {"error":"person_only"}`, whether or not the body is confirmed: an API
token, an agent and the assistant cannot start it at all.

---

## Versions and rollback

| Method | Path | Requires |
|---|---|---|
| GET | `/api/pipelines/:targetName/versions` | `view` |
| GET | `/api/pipelines/:targetName/versions/:filename/download` | `view` |
| DELETE | `/api/pipelines/:targetName/versions/:filename` | `editYaml` |
| GET | `/api/pipelines/:targetName/rollback-plan` | `view` |
| POST | `/api/pipelines/:targetName/rollback` | `run` |

Each permission is on the pipeline named in the path. A user whose grants are
on other pipelines gets 403.

`POST .../rollback` takes `{"version", "smartRollbackYaml"?, "confirmed"?}`.
A trailing `.zip` on the version is stripped for you. Prefer
`POST /api/builds/:id/rollback`, which redeploys the images a run recorded
rather than unpacking an archive.

---

## Configuration files

| Method | Path | Notes |
|---|---|---|
| GET | `/api/config/files` | The file tree |
| POST | `/api/config/content` | Read a file. Body `{type, path, keysOnly?}` |
| POST | `/api/config/save` | Write a file, taking a backup first |
| POST | `/api/config/upload` | multipart. Needs `editYaml` on the folder it writes to |
| POST | `/api/config/create-pipeline` | |
| POST | `/api/config/copy-pipeline` | |
| POST | `/api/config/create-folder` | |
| POST | `/api/config/delete-folder` | A group (`type: "yaml"`) that still holds pipelines is refused with 409 |
| POST | `/api/config/rename-folder` | |
| POST | `/api/config/move` | |
| GET | `/api/config/resources` | `view` on the folder; env files admins only |
| DELETE | `/api/config/resources` | `editYaml` on the folder; env files admins only |
| GET | `/api/config/global-resources` | Admins only |
| POST | `/api/config/global-resources/upload` | Admins only |
| DELETE | `/api/config/global-resources/:name` | Admins only |

A global resource is copied into every pipeline's workspace, which is why all
three of its routes are for admins.

`POST /api/config/content` is the interesting one. `type` is `yaml` or `env`,
`path` is relative to the pipelines directory, and the permission required
depends on what you asked for:

- `type: "yaml"` needs `editYaml`
- `type: "env"` needs `editEnv`
- a path containing `/resources/` needs `viewResources`
- a file outside any pipeline bundle needs admin

Pass `keysOnly: true` with `type: "env"` and someone holding only `editYaml`
can read it, but values are blanked. The handler returns `KEY1=\nKEY2=`, keys
with empty values, so the existing client parser still finds them. That is the
mechanism behind the "keys, never values" claim in
[AI assistant](ai-assistant.md).

Every write through `/api/config/save` backs up the previous file to
`versions/<name>.<ISO timestamp>.bak` in the same directory first.

---

## Global environment

Mounted at `/api/global-env`. Every route requires a permission on the literal
target `global-env`.

| Method | Path | Requires |
|---|---|---|
| GET | `/api/global-env/keys` | `view` on `global-env` |
| GET | `/api/global-env/keys-with-values` | `editEnv` on `global-env` |
| POST | `/api/global-env/set` | `editEnv` on `global-env` |
| DELETE | `/api/global-env/:key` | `editEnv` on `global-env` |

The split is deliberate: seeing that `DEPLOY_KEY` exists is a lesser privilege
than seeing what it is set to.

`/keys` answers `{"keys": [...]}` and `/keys-with-values` answers
`{"variables": [...]}`. Before the first variable is set there is no file,
and both lists are empty. A file that cannot be read is a 500.

### Variables, layer by layer

`layer` is `global`, `group:<path>` or `pipeline:<id>`. Changing one needs
`editEnv` on it, and a token needs **Variables: change**; a secret's value
needs **Secrets** as well.

| Method | Path | Does |
|---|---|---|
| GET | `/api/env?pipeline=<id>` or `?group=<path>` | Each layer's variables; secrets without their values |
| PUT | `/api/env` | Set one. Body `{layer, key, value, secret?, description?}` |
| PUT | `/api/env/description` | Change only its description. Body `{layer, key, description}` |
| DELETE | `/api/env` | Delete one. Body `{layer, key}` |
| POST | `/api/env/reveal` | A secret's value. Body `{layer, key}` |

`PUT /api/env/description` leaves the variable's value and its secret mark
exactly as written, and reads neither, so describing a secret reveals nothing.
`""` or `null` removes the description. A key the layer does not set is a 404.

---

## Schedules

| Method | Path | Who can call it |
|---|---|---|
| GET | `/api/schedules` | anyone; lists the schedules of pipelines they can view |
| GET | `/api/schedules/:pipeline` | `view` on the pipeline |
| POST | `/api/schedules` | `run` on the pipeline |
| DELETE | `/api/schedules/:id` | `run` on the schedule's pipeline |
| PATCH | `/api/schedules/:id/toggle` | `run` on the schedule's pipeline |

Scheduling a pipeline is running it later, so it takes the same permission as
running it now. An unknown schedule id is a 404. If the database cannot be read, the
answer is a 500, never an empty list.

---

## Webhooks

| Method | Path | What it does |
|---|---|---|
| GET | `/api/me/webhooks` | your webhooks, each with its last delivery, and the events |
| POST | `/api/me/webhooks` | add one: `{url, events, pipelines?}` → `{webhook, secret}` |
| PATCH | `/api/me/webhooks/:id` | change one: `{url?, events?, pipelines?, enabled?, newSecret?: true}` → `{webhook, secret?}` |
| DELETE | `/api/me/webhooks/:id` | delete one |
| GET | `/api/me/webhooks/:id/deliveries` | its last 50 deliveries |
| POST | `/api/me/webhooks/:id/test` | send a `ping` now → `{delivery}` |
| POST | `/api/me/webhooks/:id/deliveries/:delivery/redeliver` | send one again now → `{delivery}` |

EZPipeline posts to a webhook when one of your runs starts (`run.started`),
waits at a gate (`run.waiting_approval`), or finishes (`run.finished`),
signed with the webhook's secret in `X-EZP-Signature: sha256=<hex HMAC-SHA256
of the body>`. The secret is returned once, when the webhook is added or given
a new one. A webhook hears only about pipelines its person may view, and only
the ones in `pipelines` when that is given. A 2xx answer is delivered;
anything else is tried again for an hour. The body, the headers and how to
check a signature are in [Webhooks](webhooks.md).

A signed-in person can call all of these. An API token needs **Runs: see** to
list and **Runs: change** for the rest. A token reaches only the webhooks it
added; they are that token's, and revoking the token deletes them.

---

## Runners

Computers that run pipelines for this server, natively. See [Where pipelines run](runners.md).

| Method | Path | What it does |
|---|---|---|
| GET | `/api/runners` | the computers (an admin sees all, anyone else their own) → `{runners, server: {place: "container" \| "server"}}` |
| POST | `/api/runners` | add this computer: `{name, os, arch, appVersion}` → `{runner, secret}`. Admins, signed in; never an API token |
| PATCH | `/api/runners/:id` | `{name?, enabled?}` → `{runner}`. Its owner or an admin |
| DELETE | `/api/runners/:id` | forget it. Its owner or an admin |
| PUT | `/api/pipelines/:id/runner` | where a pipeline runs: `{runnerId}`, or `{runnerId: null}` for the server → `{ok, runsOn}`. Admins only |

A runner is `{id, name, os, arch, appVersion, enabled, state, busy, owner,
createdAt, lastSeenAt, lastRanAt, pipelines}`; `state` is `ready`, `off` or
`away`. `GET /api/targets` gives each pipeline that runs on a computer a
`runsOn: {id, name}` (`name` is null once that computer is forgotten). A run in
the history adds `runner: {id, name, waitingSince?, why?}`.

The secret is returned once. The computer sends it as `Authorization: Bearer ezr_…`
to its own three routes, which nothing else can call:

| Method | Path | What it does |
|---|---|---|
| POST | `/api/runner/poll` | `{enabled, os, arch, appVersion, envNames, running}` → `{ops}`, held up to 25 s while there is nothing |
| POST | `/api/runner/ops/:id/output` | `{lines: [["o" \| "e", text], …]}`; 410 when nobody is waiting for it |
| POST | `/api/runner/ops/:id/done` | its result; 410 when nobody is waiting for it |

An API token needs the `instance` scope: see for `GET /api/runners`, change
for the others. No token can add a computer.

---

## Settings

| Method | Path | Who |
|---|---|---|
| GET / POST | `/api/settings/smtp` | admin |
| POST | `/api/settings/smtp/test` | admin |
| GET / POST | `/api/settings/security` | admin |
| GET / POST | `/api/settings/preferences` | any logged-in user |

`/api/settings/security` is where MFA enforcement is switched on, which is what
`mfaEnforced` in `GET /api/auth/config` reports.

---

## Plugins

| Method | Path | Who |
|---|---|---|
| GET | `/api/plugins` | any logged-in user |
| POST | `/api/plugins/:id/install` | admin |

The install route is **not JSON**. It sets `Content-Type: text/plain` with
chunked encoding and streams installer output as it happens, ending with a
literal `DONE` line on success or `ERROR: <message>` on failure. Read it as a
stream and check the last line. Do not call `res.json()` on it.

---

## System

| Method | Path | Who |
|---|---|---|
| POST | `/api/system/reset` | admin |
| GET | `/api/system/storage` | admin. What the data folder holds, by kind. Cached 5 minutes; `?fresh=1` measures again |
| GET | `/api/system/storage/runs-plan` | admin. `?days=30&keep=10&keepImages=1`: what deleting old runs would remove |
| POST | `/api/system/storage/clean` | admin. Body `{"action": ...}`: `workspace` (one), `workspaces`, `runs`, `compact`, `orphans`, `backup`, `exports`, `gitCache` or `logs`. Leaves anything a live run uses |
| GET | `/health` | none, and **not** under `/api` |

`/health` returns `{"status":"ok"}`. It already exists in
`apps/server/src/app.ts`. An older version of the deployment page told you to
add it, which would have given you two.

---

## AI assistant

| Method | Path | Notes |
|---|---|---|
| GET | `/api/ai/status` | Whether an API key is configured, and which model |
| POST | `/api/ai/action` | `{action, socketId, input?, context?}` |
| POST | `/api/ai/setup` | Reports whether a key is configured |

`action` is `spawn`, `input`, `stop` or `kill`. `socketId` is **required**:
the answer streams over Socket.IO, so a request that does not name a socket is
refused rather than silently dropped. `context` on `input` is
`{pipelineId?, runId?}`, what the page shows.

`input` returns **202** immediately and streams the answer over
`assistant-delta`, `assistant-tool`, `assistant-diff`, `assistant-stopped`,
`claude-error` and `claude-exit` (plus the batched legacy `claude-output`). See
[AI assistant](ai-assistant.md#socket-events).

**These are the only routes in the codebase that return a machine-readable
error code**, in the shape the rest of the API is meant to move to:

```json
{"error":"anthropic_key_missing",
 "message":"The assistant has no Anthropic API key. Set ANTHROPIC_API_KEY ..."}
```

Codes in use here: `sockets_unavailable`, `socket_id_required`,
`socket_not_connected`, `action_required`, `input_required`,
`anthropic_key_missing`, `unknown_action`, `ai_action_failed`.

See [AI assistant](ai-assistant.md).

---

## Terminal

| Method | Path | Notes |
|---|---|---|
| GET | `/api/terminal/check-access` | `{"hasAccess": bool}` |
| POST | `/api/terminal/create` | `{socketId}` in, `{sessionId, success}` out |
| POST | `/api/terminal/input` | Owner only |
| POST | `/api/terminal/kill` | Owner or admin |

Access is admin, or `useTerminal` on the wildcard target `*`. It is never
checked per pipeline, so granting "Use Terminal" on a single pipeline grants
nothing.

Output arrives over Socket.IO as `terminal-output`, `terminal-exit` and
`terminal-error`.

---

## Agent API

Mounted at `/api/agent`. Authenticated with an **agent token**, not a JWT.

| Method | Path | Notes |
|---|---|---|
| GET | `/api/agent/config?path=...` | Reads a pipeline YAML |
| POST | `/api/agent/config` | Writes one. Body `{path, content}` |

Both refuse any path containing `.env` or `/env/` with 403, and the write
additionally requires a `.yaml` or `.yml` extension. This is the one place in
the codebase where env files are blocked outright rather than gated by
permission.

The write rejects an empty `content` as a missing field, so you cannot blank a
file through this route.

The ones already made are listed and revoked through the JWT-authenticated
routes, by admins only. New ones are not made: use a personal API token.

| Method | Path | Who |
|---|---|---|
| GET | `/api/agent-tokens` | admin |
| DELETE | `/api/agent-tokens/:id` | admin |

---

## MCP

`POST /api/mcp` is a Model Context Protocol server (Streamable HTTP, stateless,
JSON responses), for Claude Code, Claude Desktop, Cursor or any MCP client.
Authenticate with an API token from Settings › Tokens & agents, as
`Authorization: Bearer ezp_...`; Connect an agent, in the same place, makes one
and gives you the line to paste. `GET` and `DELETE` answer 405.

Each tool calls this REST API with the same token, so the token's grant and
your per-pipeline permissions apply, and writes are audited under your name.
An agent can do anything the API can, within that grant: tools for the common
work (`whoami`, `list_pipelines`, `get_pipeline`, `list_groups`, `list_runs`,
`get_run`, `get_run_log`, `run_pipeline`, `approve_run`, `abort_run`,
`update_pipeline_yaml`, `list_env`, `set_env_var`, `describe_env_var`, `list_watches`,
`set_watch`, `list_schedules`, `set_schedule`, `list_docs`, `read_doc`), and
for everything else `api_reference` (the endpoints this token may call) and
`api_request` (call one). A tool the token may not use is not listed.
`list_env` never returns a secret's value, and `describe_env_var` changes
only a description, on a pipeline, a group or app-wide, without reading one. File uploads (multipart) are not
available through `api_request`.

`run_pipeline` also takes an optional `branch`, to build a branch other than the pipeline's own; a pipeline can refuse it ([agents.md](agents.md)).

To follow a run, `get_run` takes `wait_seconds` (up to 50): it answers as soon
as the run waits at a gate or finishes, or when the wait ends, with `changed`
saying which. A program with an address of its own can be told instead, with a
[webhook](webhooks.md).

---

## Real-time: SSE for builds, Socket.IO for everything else

This is the single most misdescribed part of the old documentation, so it is
spelled out.

### Build progress: Server-Sent Events

```
POST /api/logs-stream/ticket          -> {"ticket":"...","expiresIn":30}
GET  /api/logs-stream?ticket=<ticket>    text/event-stream
```

`EventSource` cannot set headers, so the browser first trades its session for
a ticket that works once and expires in seconds, and puts that in the URL.
The session token itself is never put in a URL, where proxies and browser
history would keep it. Anything that can set a header (curl, a script) can
send `Authorization: Bearer <token>` to `/api/logs-stream` instead.

Each message is `data: {"type": "<event>", "data": <build>}`, plus an initial
`{"type":"connected"}`. The event names use **underscores**:

| `type` | When |
|---|---|
| `connected` | On subscribe |
| `build_start` | A build began |
| `progress` | A step finished, percentage moved |
| `build_complete` | Finished |
| `build_error` | Failed |
| `build_aborted` | Cancelled |

`build_paused` is emitted internally when a build stops at an `approval` step
but is **not** forwarded to this stream, so a UI watching only SSE cannot see
a build enter the waiting state. That is a gap in
`apps/server/src/routes/index.ts`, not something you have configured wrongly.

There is no `build:log` event and never has been. Log lines reach the browser
because `Logger` registers the same SSE response as a log client, not as a
distinct build event.

### Socket.IO

Used only by the AI assistant and the terminal, on the events listed in those
sections. The server registers exactly one handler on connection, for
`disconnect`. There is no `authenticate` event and no `subscribe:build` event.
Sending either does nothing.

---

## Endpoints that never existed

Previous versions of this page documented these. None of them are registered.
All six return 404, verified against a running server.

| Documented as | Reality |
|---|---|
| `POST /api/abort-pipeline` | Use `POST /api/abort` or `POST /api/builds/:id/abort` |
| `POST /api/rollback` | Use `POST /api/pipelines/:targetName/rollback` |
| `POST /api/upload-yaml` | Use `POST /api/config/upload` |
| `POST /api/upload-env` | Use `POST /api/config/save` with `type: "env"` |
| `GET` / `POST /api/env/:targetName` | Use `POST /api/config/content` and `/api/config/save` |
| `DELETE /api/users/:userId/permissions/:permissionId` | Resend the full set to `POST /api/users/:id/permissions` |

The old page also described a `read` / `write` / `admin` access-level model.
That model was replaced by the seven granular flags and nothing in the code
still speaks it, apart from a compatibility shim that maps `read` to `canView`
and `write` to `canEditYaml`.

---

## Rate limiting and versioning

`POST /api/login` is rate limited: after 10 failed attempts on one account, or
30 from one address, within 15 minutes, it answers
`429 {"error":"too_many_attempts"}` with a `Retry-After` header in seconds. A
successful login clears the count for that account. Nothing else is limited.

The API carries no version prefix.

---

[Back to the documentation index](README.md)
