# Connect an agent (MCP)

EZPipeline is an MCP server. An AI agent such as Claude Code, Claude Desktop,
Cursor or VS Code's agent can connect to it and see your pipelines, read why a
run failed, and (if you let it) start runs or change a pipeline.

## Set it up

Settings › **Connect an agent** walks you through it:

1. **Make a token** for the agent: a name, what it may do, and when it
   expires. *Read* sees pipelines, runs, logs and docs; *Run* can also start,
   approve and abort runs; *Full* can also change YAML and variables.
2. **Add it to your agent**: copy the command or config for yours. For
   Claude Code:

   ```sh
   claude mcp add --transport http ezpipeline https://your-server/api/mcp \
     --header "Authorization: Bearer ezp_…"
   ```

3. **Test the connection** from the same page.

The token is shown once. Make one per agent and machine, so you can revoke
one without breaking the others.

## What it can do

| Tool | Does |
|---|---|
| `list_pipelines`, `get_pipeline` | Pipelines, and a pipeline's YAML |
| `list_runs`, `get_run`, `get_run_log` | Runs, their steps, why one failed, its log |
| `run_pipeline`, `approve_run`, `abort_run` | Start, approve or stop a run (Run or Full) |
| `update_pipeline_yaml`, `list_env`, `set_env_var` | Change a pipeline (Full) |
| `list_docs`, `read_doc` | This documentation, and the YAML reference |

An agent can never do more than you can: each tool goes through the same
checks as the web app, as you, and every change it makes is in the audit log
under your name. Secret values are never shown to it.

## Details

The endpoint is `/api/mcp` on your server, over Streamable HTTP. It is
stateless: POST only, no session. A pipeline that asks for confirmation before
each run makes the agent ask you first.
