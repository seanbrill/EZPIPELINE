# Connect an agent (MCP)

EZPipeline is an MCP server. An AI agent such as Claude Code, Claude Desktop,
Cursor or VS Code's agent can connect to it and do anything the API can: see
your pipelines, read why a run failed, and, if you let it, start runs, turn
auto deploy on, change a pipeline or its variables.

## Set it up

Settings › Tokens & agents › **Connect an agent** walks you through it:

1. **Name it**, and choose when its token expires.
2. **Choose what it may do**, area by area: None, See or Change for
   pipelines, runs, variables, files, auto deploy and schedules, git keys,
   your account (and, for admins, the instance and its users); None or Allow
   for approving runs, reading secret values, and export and import. Start
   from *Read only*, *Run pipelines* or *Everything you can do* and change
   any row.
3. **Add it to your agent**: copy the command or config for yours. For
   Claude Code (`--scope user` gives it to Claude Code in every folder, not
   just the one you run it in):

   ```sh
   claude mcp add --transport http --scope user ezpipeline https://your-server/api/mcp \
     --header "Authorization: Bearer ezp_…"
   ```

4. **Test the connection** from the same page.

The token is shown once. Make one per agent and machine, so you can revoke
one without breaking the others. To give it more or less later, use **Edit
what it may do** on it: the agent keeps the same token. API tokens for
scripts (Settings › Tokens & agents › New API token) choose their permissions the same way.

## What it can do

| Tool | Does |
|---|---|
| `list_pipelines`, `get_pipeline`, `list_groups` | Pipelines, a pipeline's YAML, groups |
| `list_runs`, `get_run`, `get_run_log` | Runs, their steps, why one failed, its log. `get_run` with `wait_seconds` waits for the run to reach a gate or finish |
| `run_pipeline`, `approve_run`, `abort_run` | Start, approve or stop a run |
| `update_pipeline_yaml`, `list_env`, `set_env_var` | Change a pipeline and its variables |
| `describe_env_var` | Describe a variable on a pipeline, a group or app-wide, without its value |
| `list_watches`, `set_watch`, `list_schedules`, `set_schedule` | Auto deploy and schedules: see them, turn them on or off |
| `api_reference`, `api_request` | Everything else the API can do: the endpoints this agent may call, and a call to one |
| `list_docs`, `read_doc` | This documentation, and the YAML reference |

A program with an address of its own can be told when a run finishes instead
of asking: see [Webhooks](/docs/webhooks).

It only sees the tools its permissions allow. An agent can never do more than
you can: each tool goes through the same checks as the web app, as you, and
every change it makes is in the audit log under your name. No agent can reach
passwords, sign-in codes, tokens, the terminal or the assistant, and secret
values are shown only if you allow it.

## Details

The endpoint is `/api/mcp` on your server, over Streamable HTTP. It is
stateless: POST only, no session. A pipeline that asks for confirmation before
each run makes the agent ask you first.
