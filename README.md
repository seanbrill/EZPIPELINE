# EZPIPELINE

A self-hosted CI/CD tool. You describe a pipeline in a YAML file, EZPIPELINE
runs the steps as shell commands on the machine hosting it, and streams the
output to a web interface as it happens.

[![License](https://img.shields.io/badge/License-Apache%202.0-blue.svg)](LICENSE)

---

## What it is, and what that implies

There is no container per step, no remote runner and no queue. One Node
process owns everything: the database, the pipeline files, and the child
processes that run your steps.

That is the appeal, and it is also the thing to understand before you deploy
it. **Pipeline steps run as the EZPIPELINE user, on the EZPIPELINE host, with
no isolation.** Anyone who can edit a pipeline's YAML can run code on that
machine. Put it somewhere you would be willing to give those people a shell.

---

## What it does

- **Pipelines from YAML.** Steps run in order, with per-step working
  directory, shell, environment and error handling.
- **Live build output.** Progress and logs stream to the browser over
  Server-Sent Events while the build runs, and Socket.IO carries the rest of the live updates.
- **Per-pipeline permissions.** Seven independent flags, so "can deploy" and
  "can rewrite the deploy script" are separable.
- **Versioning and rollback.** Successful builds are archived; a rollback
  unzips one and re-runs the deploy half of the pipeline.
- **Approval gates.** A step can pause the build until someone releases it.
- **Scheduling.** Cron expressions per pipeline.
- **Runs where it must.** A pipeline runs on the server, in its container, or
  natively on a computer running the desktop app (a Mac that builds the Mac app,
  say), with one dashboard saying where each runs. See [Where pipelines run](docs/runners.md).
- **Webhooks.** Signed posts to an address of yours when a run starts, waits
  at a gate, or finishes, tried again for an hour. See [Webhooks](docs/webhooks.md).
- **An AI assistant.** Talks to the Anthropic API and reaches your instance
  through twelve defined tools, with no shell and no filesystem access.
- **Plugins.** Directories whose binaries are added to the pipeline's `PATH`.
- **Kubernetes apply.** A `kubernetes:` block runs `kubectl apply` after the
  last step. Read [what it does and does not do](docs/kubernetes.md) first.
- **Phone alerts.** Web Push to a paired phone when a run needs you or ends.
- **Git watches.** Poll a repository and start a pipeline when a branch moves.
- **JWT authentication**, with optional email-code MFA, passkeys and
  authenticator-app codes.

### Not built

Listing this is more useful than a roadmap. None of the following exist:
rate limiting beyond failed sign-ins (which are counted and slowed),
password reset by email (`npm run reset-password` is the way back in), token
refresh, SSO, a queue or a cluster of server nodes, GitHub or GitLab API
integration (a git watch polls any repository you name), email or chat
notifications (alerts go to a paired phone and to webhooks), or a metrics
dashboard.

The server has several hundred automated tests: `NODE_ENV=development npm test`.

---

## Quick start

Node **20 or newer** is required. `better-sqlite3` has no prebuilt binary for
Node 18 and the failure looks like a Python error.

### With Docker

```bash
git clone <repository-url>
cd EZPIPELINE
node scripts/docker.mjs
```

Checks Docker is running, checks your ports agree, builds on first run, and
starts the stack. Server on 5001, client on 5173.

### Without Docker

```bash
git clone <repository-url>
cd EZPIPELINE
npm install
npm run init
cp .env.example .env      # then set JWT_SECRET
npm run start
```

Open **http://localhost:5173**, create the first admin user, and you are in.
The client port comes from `ezpipeline.config.json`.

### Set `JWT_SECRET` before anyone else uses it

```bash
JWT_SECRET=$(openssl rand -hex 32)
```

Unset, the server refuses to start, unless `NODE_ENV` is `development` (or
`test`), where it uses a throwaway key that must never be deployed. Use at
least 32 characters.

---

## Documentation

**[Start at the documentation index](docs/README.md).**

Every page there was checked against the code in `apps/` and corrected where
the two disagreed. Several now say a feature is missing or unenforced where
they used to say it worked.

| | |
|---|---|
| [Setup and installation](docs/setup.md) | Get it running |
| [Pipeline guide](docs/pipeline-guide.md) | Build something that runs |
| [Pipeline schema](docs/pipeline-schema.md) | Every YAML field, and which ones are read |
| [Permissions](docs/permissions.md) | The seven flags, and where nothing is checked |
| [Authentication](docs/authentication.md) | Login, MFA, agent tokens |
| [Configuration](docs/configuration.md) | Real settings, and the ones that do nothing |
| [Architecture](docs/architecture.md) | How the pieces fit |
| [API reference](docs/api-reference.md) | Every route, with real response shapes |
| [AI assistant](docs/ai-assistant.md) | The twelve tools, and its actual boundaries |
| [Development](docs/development.md) | Contributing, and the conventions |
| [Deployment](docs/deployment.md) | Docker, PM2, reverse proxy, backups |
| [Kubernetes](docs/kubernetes.md) | The `kubernetes:` block, plus an AKS cheat sheet |
| [Scripts and commands](docs/scripts.md) | Every script, and which ones destroy data |
| [Troubleshooting](docs/troubleshooting.md) | Symptoms and fixes |

---

## Layout

```
EZPIPELINE/
  apps/
    client/           React 19 + Vite 7 + Tailwind 4
    desktop/          Electron app
    site/             Next.js website
    server/           Express 5 + better-sqlite3 + Socket.IO
      src/            routes, controllers, services, migrations
      data/           app.db, pipelines, plugins
      logs/
      public/         the built client, served in production
  docs/
  scripts/
  ezpipeline.config.json
  Dockerfile          the shipped image
  docker-compose.yml  dev stack, plus a prod profile
```

The client builds **into `apps/server/public`**, not `apps/client/dist`. There
is no copy step.

---

## Stack

**Server**: Node 20+, Express 5, SQLite via better-sqlite3, Socket.IO,
JWT plus bcrypt, Winston, node-cron, the Anthropic SDK.

**Client**: React 19, Vite 7, TailwindCSS 4, React Router 7, xterm.js,
Lucide, Socket.IO client.

---

## Scripts

| Command | What it does |
|---|---|
| `npm run start` | Server and client, watch mode |
| `npm run dev:server` / `npm run dev:client` | One half only |
| `npm run build` | Build both workspaces |
| `npm run reset` | **Deletes what you choose** (`--smart`: users, database, plugins, logs, build history) |
| `npm run package` / `npm run build:dist` | Build the Docker image |
| `npm run build:local` | Image with **your data baked in**. Contains secrets |
| `node scripts/docker.mjs` | Start the Docker stack |

`npm run reset` asks what to reset, and with no terminal to ask in it
resets nothing. Name an action to skip the menu, for example
`npm run reset -- --smart`. See
[Scripts](docs/scripts.md#npm-run-reset).

---

## Configuration

`ezpipeline.config.json` at the root for ports, paths and the auth switch;
`.env` at the root for secrets. Copy `.env.example`.

```json
{
  "ports": { "client": 5173, "server": 5001 },
  "paths": { "data": "apps/server/data",
             "logs": "apps/server/logs" },
  "auth":  { "required": true }
}
```

`paths.data` holds the database (`app.db`), pipelines and plugins;
`EZP_DATA_DIR` overrides it. Setting `auth.required` to `false`
disables authentication and authorization together, for everyone.

Full details, including the settings that are read by nothing, in
[Configuration](docs/configuration.md).

---

## Contributing

See [Development](docs/development.md) for the loop, the layout and the
conventions. In short: `.js` on relative imports, errors as a snake_case code
**with** a human message, never an empty array to signal failure, comments
that say why and what was rejected, and no em dashes anywhere.

If you change an API route, update
[the API reference](docs/api-reference.md) in the same commit.

---

## License

Apache 2.0. See [LICENSE](LICENSE).
