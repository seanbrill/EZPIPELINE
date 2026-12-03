# AI assistant

EZPIPELINE ships with an assistant you can talk to in plain language: "list my
pipelines", "add a build step to staging", "which env vars does test need". It
reaches your instance through a fixed set of tools rather than by poking at
files, and this page is mostly about where the edges of that set are.

The assistant calls the Anthropic API from
`apps/server/src/services/AnthropicAssistant.ts`. It acts for the person
using it, with their permissions; see [What it cannot do](#what-it-cannot-do).

---

## Setting it up

One environment variable, in the `.env` at the root of the install:

```bash
ANTHROPIC_API_KEY=sk-ant-...
```

Restart the server. That is the whole setup: there is no install step, no
login flow, and deliberately **no field in the interface to paste a key
into**. A key entered through the browser would have to travel to the server
and be stored somewhere the browser could reach it again. Keeping it in the
server environment means only someone with shell access on the host can set
it.

Optionally:

```bash
ANTHROPIC_MODEL=claude-opus-5     # the default
```

which exists so you can trade capability for cost without rebuilding.

If the key is missing, the assistant says so in the chat panel with the
variable name, the file, and the fact that a restart is needed. It does not
fail with a bare code.

### Checking

```bash
curl -s -H "Authorization: Bearer $TOKEN" localhost:5001/api/ai/status
```

```json
{"engine":"anthropic-api","configured":true,"model":"claude-opus-5","message":null}
```

`configured: false` comes with a `message` saying which variable to set.

---

## What it can do

Eleven tools. This list is the complete set of effects the assistant can have
on your instance; it has no shell and no filesystem access outside them.

### Reading

| Tool | What it does |
|---|---|
| `list_pipelines` | Every pipeline and its status |
| `read_yaml_config` | The contents of a pipeline YAML |
| `get_env_keys` | Variable **names** from a pipeline `.env`, never values |
| `get_global_env_keys` | The same for the global env file |
| `get_global_resources` | Files in the global resources directory |
| `get_build_history` | Past builds |
| `list_documentation` | Filenames in this `docs/` directory |
| `read_documentation` | The contents of one of them |

### Writing

| Tool | What it does |
|---|---|
| `update_yaml_config` | Rewrites a pipeline YAML |
| `set_env_variable` | Sets one key in a pipeline `.env` |
| `set_global_env_variable` | Sets one key globally |

### What it deliberately cannot do

The MCP server exposes sixteen tools. The assistant gets eleven. The five it
does not get are the destructive ones: `execute_rollback`,
`generate_rollback_plan`, `delete_global_env_variable`,
`delete_global_resource` and `move_pipeline`.

The reasoning is written into the source and worth repeating: a chat box with
no confirmation step should not be able to roll back production or delete a
global resource on the strength of a sentence that might have come from a
pasted log line. If you ask the assistant to roll something back, it will tell
you it cannot and point you at the UI. External MCP clients still get the full
sixteen; see [The MCP server is still there](#the-mcp-server-is-still-there).

### Why the env tools are split

`get_env_keys` parses the file and returns only names, so the model can answer
"is `DEPLOY_KEY` set?" without seeing what it is set to. `set_env_variable`
writes one key by reading the file, replacing one line and writing it back,
entirely inside the server. Values never enter the model's context in either
direction.

---

## What it cannot do

The assistant has no shell and no filesystem access of its own. Every effect
it can have is one of the eleven tools above, each of which validates its own
arguments. File paths go through a containment check that rejects absolute
paths, rejects any `..` segment, and checks again after resolving that the
result is still inside the pipelines directory.

Every tool call is also checked against the person using the assistant. A
conversation belongs to whoever started it, and each tool checks that
person's grants on the pipeline it touches:

| Tool | Needs, on that pipeline, with Use Claude |
|---|---|
| `list_pipelines`, `get_build_history` | `view` (others are left out) |
| `read_yaml_config`, `update_yaml_config` | `editYaml` |
| `get_env_keys` | `editEnv` or `editYaml` |
| `set_env_variable` | `editEnv` |
| `get_global_env_keys` / `set_global_env_variable` | `view` / `editEnv` on `global-env` |
| `get_global_resources` | admin |

A file outside every pipeline's folder is for admins only. So "it cannot read
files outside your pipelines" and "it cannot do what you cannot" are enforced
by code, not asked of the model in a prompt.

---

## Using it

1. Open the assistant with **Assistant** in the top bar, or <kbd>⌘J</kbd>
   (<kbd>Ctrl+J</kbd> on Windows and Linux).
2. Ask it something.

That is it. There is no initialize step and no authentication step.

The assistant opens as a panel down the right of the app and pushes the page
over rather than covering it. Below 1680px wide the sidebar folds to its rail
while the panel is open, and below 1280px the panel lies over the page instead.
On a phone it fills the screen. Whether it is open is remembered per browser.

- **Answers stream as they are written**, a word at a time.
- **Each tool call is a line**: what it read or changed, a tick or a cross, and
  its output when you open it. A variable's value is never shown there.
- **A file it changes is shown as a diff**, with a link to the pipeline's
  Versions tab, where the version before it was backed up.
- **What is on screen goes with your message.** On a pipeline or a run, a chip
  above the box names it, so "this pipeline" means that one. The × leaves it
  out. The page sends only the id; the server looks it up and checks you may
  see it.
- **Stop** ends an answer at once. A tool already running finishes; the ones
  after it do not run. What it had written stays, and the next message carries
  on from there.
- **+** starts a new conversation; **⋯** copies this one or turns the
  assistant off (back on in Settings › Appearance).

Enter sends, Shift+Enter starts a new line. A new conversation is cheap: it
clears an array in the server process rather than killing and respawning
anything.

---

## The API

| Method | Path | Notes |
|---|---|---|
| GET | `/api/ai/status` | The shape above |
| POST | `/api/ai/action` | `{action, socketId, input?, context?}` |

`action` is one of:

| Action | What happens |
|---|---|
| `spawn` | Start or restart the conversation. Returns `{status:"started"}` |
| `input` | Send a message. Returns `202 {status:"streaming"}` immediately |
| `stop` | End the answer being written. Returns `{status:"stopping"}`, or `{status:"idle"}` if nothing was |
| `kill` | Discard the conversation. Emits `claude-exit` |

`context` on `input` is `{pipelineId?, runId?}`: what the page is showing.
Only ids are taken; the server finds what they name, checks the person may see
it, and puts one line saying so before their message (an `<on_screen>` note
the model is told comes from EZPIPELINE, not from the person).

`socketId` is **required** on every action. The answer streams over Socket.IO,
so a request that does not say which socket to stream to is answered with
`409 socket_not_connected` or `400 socket_id_required` rather than being
silently dropped.

`input` returns 202 without waiting. An answer involving tool calls can run for
a minute or more, and holding the POST open for it makes the browser's `fetch`
time out mid-answer while the stream is arriving perfectly well.

### One socket, never broadcast

The previous implementation fell back to `io.emit()` whenever it could not
find the requesting socket, which sent one operator's transcript, including
pipeline contents and variable names, to **every** connected browser. There is
no fallback now. If the socket is gone, the request says so.

### Socket events

| Event | Meaning |
|---|---|
| `assistant-delta` | The next piece of the answer, as written (a few characters) |
| `assistant-tool` | `{id, name, summary, state}`: a tool call started (`running`) or ended (`ok`, `error`, with `detail`, its output cut to 600 characters). `summary` is the path, pipeline, key or group it was about, never a value |
| `assistant-diff` | `{id, path, pipelineId?, pipeline?, before, after}`: a file it changed. `before` and `after` are empty past 120,000 characters together |
| `assistant-stopped` | The answer was stopped |
| `claude-output` | The answer again, in paragraph-sized chunks (for older clients) |
| `claude-error` | Something failed, with a sentence explaining it |
| `claude-exit` | The turn ended, or the conversation was discarded |
| `claude-init-complete` | The session is ready (after `spawn`) |

The `claude-` names are legacy; the panel uses the `assistant-` events and
`claude-error` / `claude-exit`.

---

## Conversation state

Held per socket, in memory, in the server process:

| Limit | Value | Why |
|---|---|---|
| Max tokens per answer | 16,000 | A ceiling so a runaway generation cannot run up a bill |
| Tool rounds per message | 12 | The loop needs a stop that does not depend on the model choosing one |
| Messages kept | 60 | Trimmed on turn boundaries only |
| Idle expiry | 2 hours | |
| Concurrent sessions | 50, least-recently-used evicted | |

One in-flight request per socket. A second would interleave into the same
history.

Trimming happens on turn boundaries because a tool-use message and its result
have to stay together; slicing between them makes the API reject the whole
conversation.

Because state lives in the server process, restarting the server clears every
conversation. Nothing is persisted, and nothing about your chats reaches the
database.

---

## Permissions

The `useClaude` flag decides who may use the assistant. See
[Permissions](permissions.md).

It is worth being precise about what that grant now means, because it changed.
Under the CLI engine, `useClaude` was effectively shell access on the host.
It is not any more: the assistant can read and write pipeline YAML, read env
keys, and set env values, and that is the whole list. That is still a
significant grant, roughly equivalent to `editYaml` plus `editEnv` across
every pipeline, since the tools do not currently filter by the calling user's
per-pipeline permissions. Treat `useClaude` as at least as strong as those two
flags, everywhere.

---

## The MCP server is still there

`apps/server/src/services/MCPServer.ts` is unchanged and still exposes all
sixteen tools over Model Context Protocol, for external MCP clients. The
in-app assistant does not use it.

Calling the controllers directly rather than speaking JSON-RPC to a
subprocess was a deliberate choice: MCP exists to cross a process boundary,
the CLI *was* that boundary, and it is gone. Running a second process would
have meant a second `better-sqlite3` writer against the same database file for
no benefit.

The cost of that choice is real and worth knowing: there are now two
descriptions of the same capability surface, and they can drift. Two guards in
particular are duplicated rather than shared, the `.env` read block and the
path containment check, because they live inside `MCPServer`'s switch
statement rather than in the controllers.

---

## Troubleshooting

**"The assistant has no Anthropic API key."** Exactly what it says. Set
`ANTHROPIC_API_KEY` in the root `.env` and restart the server. There is no way
to set it from the interface.

**Nothing appears in the window.** Output is Socket.IO, not SSE. Check that
`/socket.io/` is reachable; behind a reverse proxy it needs an explicit
upgrade rule. See [Deployment](deployment.md#reverse-proxy).

**"That websocket is no longer connected."** The page reconnected with a new
socket id between your request and the answer. Reload and try again.

**It refuses to roll something back.** Correct, and intentional. Rollback is
one of the five tools the assistant does not have. Use the Versions tab.

**It says it cannot read a path.** The containment check rejected it. Paths
must be relative and inside the pipelines directory. Unlike the old engine,
this refusal comes from code rather than from the model choosing to decline.

---

[Back to the documentation index](README.md)
