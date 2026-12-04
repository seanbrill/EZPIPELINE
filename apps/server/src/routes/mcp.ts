/**
 * /api/mcp: EZPipeline as an MCP server for agents elsewhere (Phase 14, f174).
 *
 * Claude Code, Claude Desktop, Cursor, VS Code or anything that speaks MCP
 * over Streamable HTTP connects with a personal API token:
 *
 *   claude mcp add --transport http ezpipeline https://host/api/mcp \
 *     --header "Authorization: Bearer ezp_…"
 *
 * Stateless: each request gets its own server and transport, so nothing is
 * held between calls and any instance behind a proxy can answer.
 *
 * Every tool calls this server's own REST API over loopback WITH THE SAME
 * TOKEN, so an agent can do exactly what its token may, no more: the token's
 * level (read, run, full) and its person's permissions on each pipeline are
 * checked by the same code that checks the web app, and every write lands in
 * the audit log as that person. The older stdio server (services/MCPServer.ts)
 * reads the database directly and stays for local use by an admin.
 */
import { Router } from "express";
import fs from "fs";
import path from "path";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { z } from "zod";
import { authenticateToken } from "../middleware/auth.js";
import { DOCS_DIR, PORT } from "../config/index.js";
import { runningVersion } from "../services/version.js";

const router = Router();

type Call = <T = any>(p: string, init?: { method?: string; body?: unknown }) => Promise<T>;

function loopback(auth: string): Call {
  const base = `http://127.0.0.1:${PORT}/api`;
  return async (p, init = {}) => {
    const r = await fetch(base + p, {
      method: init.method ?? (init.body !== undefined ? "POST" : "GET"),
      headers: { Authorization: auth, "Content-Type": "application/json", "X-EZP-Via": "mcp" },
      body: init.body !== undefined ? JSON.stringify(init.body) : undefined,
    });
    const text = await r.text();
    let data: any;
    try { data = text ? JSON.parse(text) : {}; } catch { data = { raw: text.slice(0, 2000) }; }
    if (!r.ok) {
      const why = data?.message ?? data?.error ?? `${r.status} ${r.statusText}`;
      throw new Error(r.status === 403 ? `Not allowed: ${why} (the token's level or its person's permissions refuse it)` : why);
    }
    return data;
  };
}

const text = (v: unknown) => ({ content: [{ type: "text" as const, text: typeof v === "string" ? v : JSON.stringify(v, null, 2) }] });
const fail = (e: unknown) => ({ content: [{ type: "text" as const, text: `Error: ${(e as Error).message}` }], isError: true });

interface Target { id: string; appName: string; group?: string; environment?: string; description?: string; filePath?: string; steps?: { name: string; type?: string }[]; permissions?: Record<string, boolean>; requireConfirmation?: boolean }
interface Run { id: string; pipelineId: string; pipelineName: string; buildNumber: number; status: string; startTime: string; endTime?: string; duration?: number; triggeredBy?: string; error?: string; activeStep?: string; commitSha?: string; commits?: { shortSha: string; subject: string; author: string }[]; steps: { name: string; status: string; type?: string; duration?: number; failure?: { exitCode?: number | null; meaning?: string; lastLines?: string[] } }[] }

/** A pipeline by id, or by name when that names exactly one. */
async function findPipeline(call: Call, ref: string): Promise<Target> {
  const { targets } = await call<{ targets: Target[] }>("/targets");
  const exact = targets.find((t) => t.id === ref);
  if (exact) return exact;
  const byName = targets.filter((t) => t.appName.toLowerCase() === ref.toLowerCase() || `${t.group ?? ""}/${t.appName}`.toLowerCase() === ref.toLowerCase());
  if (byName.length === 1) return byName[0];
  if (byName.length > 1) throw new Error(`"${ref}" names ${byName.length} pipelines: use an id (${byName.map((t) => t.id).join(", ")}).`);
  throw new Error(`No pipeline "${ref}" that this token can see. list_pipelines shows them.`);
}

const runSummary = (r: Run) => ({
  run_id: r.id, pipeline: r.pipelineName, pipeline_id: r.pipelineId, number: r.buildNumber, status: r.status,
  started: r.startTime, ended: r.endTime ?? null, duration_ms: r.duration ?? null, triggered_by: r.triggeredBy ?? null,
  waiting_at: r.status === "paused" ? r.activeStep ?? null : undefined,
  commit: r.commits?.[0] ? `${r.commits[0].shortSha} ${r.commits[0].subject}` : r.commitSha ?? null,
});

function buildServer(call: Call): McpServer {
  const server = new McpServer({ name: "ezpipeline", version: runningVersion() }, {
    instructions: "EZPipeline runs CI/CD pipelines described in YAML. Find pipelines with list_pipelines, see runs with list_runs, read why one failed with get_run and get_run_log, start one with run_pipeline. What you can do is what the API token you connected with may do.",
  });

  server.registerTool("whoami", {
    title: "Who am I", description: "The person this connection acts as, and the EZPipeline version.",
    annotations: { readOnlyHint: true },
  }, async () => {
    try {
      const me = await call("/users/me");
      return text({ username: me.username, display_name: me.displayName, admin: me.isAdmin, version: runningVersion() });
    } catch (e) { return fail(e); }
  });

  server.registerTool("list_pipelines", {
    title: "List pipelines", description: "Every pipeline this token can see, with its group, environment and last run. Filter by group path or text.",
    inputSchema: { group: z.string().optional().describe("Only this group and the groups inside it, e.g. 'Clients/Acme'"), query: z.string().optional().describe("Text to match in the name, id or description") },
    annotations: { readOnlyHint: true },
  }, async ({ group, query }) => {
    try {
      const [{ targets }, { history }] = await Promise.all([call<{ targets: Target[] }>("/targets"), call<{ history: Run[] }>("/builds/history")]);
      const last = new Map<string, Run>();
      for (const r of [...history].sort((a, b) => b.startTime.localeCompare(a.startTime))) if (!last.has(r.pipelineId)) last.set(r.pipelineId, r);
      const q = query?.toLowerCase();
      const list = targets
        .filter((t) => !group || (t.group ?? "") === group || (t.group ?? "").startsWith(`${group}/`))
        .filter((t) => !q || `${t.appName} ${t.id} ${t.description ?? ""}`.toLowerCase().includes(q))
        .map((t) => {
          const r = last.get(t.id);
          return { id: t.id, name: t.appName, group: t.group ?? "", environment: t.environment ?? null, steps: t.steps?.length ?? null, can_run: t.permissions?.canRun ?? null, last_run: r ? { run_id: r.id, number: r.buildNumber, status: r.status, started: r.startTime } : null };
        });
      return text(list.length ? list : "No pipelines match.");
    } catch (e) { return fail(e); }
  });

  server.registerTool("get_pipeline", {
    title: "Get a pipeline", description: "A pipeline's details and its YAML (when this token may read it).",
    inputSchema: { pipeline: z.string().describe("Pipeline id, or its name when unique") },
    annotations: { readOnlyHint: true },
  }, async ({ pipeline }) => {
    try {
      const t = await findPipeline(call, pipeline);
      let yaml: string | null = null;
      if (t.filePath) { try { yaml = (await call<{ content: string }>("/config/content", { body: { type: "yaml", path: t.filePath } })).content; } catch { yaml = null; } }
      return text({ id: t.id, name: t.appName, group: t.group ?? "", environment: t.environment ?? null, description: t.description ?? null, steps: t.steps?.map((s) => s.name) ?? null, permissions: t.permissions ?? null, yaml: yaml ?? "(not readable with this token)" });
    } catch (e) { return fail(e); }
  });

  server.registerTool("list_runs", {
    title: "List runs", description: "Recent runs, newest first. Filter by pipeline and status.",
    inputSchema: {
      pipeline: z.string().optional().describe("Pipeline id or name"),
      status: z.enum(["running", "waiting", "failed", "success", "aborted"]).optional().describe("waiting = paused at an approval gate"),
      limit: z.number().int().min(1).max(100).optional().describe("Default 20"),
    },
    annotations: { readOnlyHint: true },
  }, async ({ pipeline, status, limit }) => {
    try {
      const id = pipeline ? (await findPipeline(call, pipeline)).id : null;
      const { history } = await call<{ history: Run[] }>("/builds/history");
      const want = status === "waiting" ? "paused" : status === "failed" ? ["failed", "error"] : status;
      const runs = [...history].sort((a, b) => b.startTime.localeCompare(a.startTime))
        .filter((r) => !id || r.pipelineId === id)
        .filter((r) => !want || (Array.isArray(want) ? want.includes(r.status) : r.status === want))
        .slice(0, limit ?? 20).map(runSummary);
      return text(runs.length ? runs : "No runs match.");
    } catch (e) { return fail(e); }
  });

  server.registerTool("get_run", {
    title: "Get a run", description: "One run: its steps with their status and time, why a failed step failed, and its commits.",
    inputSchema: { run_id: z.string() },
    annotations: { readOnlyHint: true },
  }, async ({ run_id }) => {
    try {
      const { history } = await call<{ history: Run[] }>("/builds/history");
      const r = history.find((x) => x.id === run_id);
      if (!r) throw new Error("No such run that this token can see.");
      return text({
        ...runSummary(r), error: r.error ?? null,
        steps: r.steps.filter((s) => s.type !== "action").map((s, i) => ({ n: i + 1, name: s.name, status: s.status, duration_ms: s.duration ?? null, ...(s.failure ? { failure: { exit_code: s.failure.exitCode ?? null, meaning: s.failure.meaning ?? null, last_lines: s.failure.lastLines?.slice(-10) ?? [] } } : {}) })),
        commits: r.commits ?? [],
      });
    } catch (e) { return fail(e); }
  });

  server.registerTool("get_run_log", {
    title: "Read a run's log", description: "A run's log lines: the end by default, one step's with `step`, or only errors.",
    inputSchema: {
      run_id: z.string(),
      step: z.string().optional().describe("A step's name, to read only its lines"),
      tail: z.number().int().min(1).max(2000).optional().describe("How many lines from the end (default 200)"),
      errors_only: z.boolean().optional(),
    },
    annotations: { readOnlyHint: true },
  }, async ({ run_id, step, tail, errors_only }) => {
    try {
      const data = await call<{ lines: { text: string; stepIndex: number | null; level: string }[] }>(`/builds/${encodeURIComponent(run_id)}/logs`);
      let lines = data.lines ?? [];
      if (step) {
        const { history } = await call<{ history: Run[] }>("/builds/history");
        const r = history.find((x) => x.id === run_id);
        const i = r ? r.steps.findIndex((s) => s.name === step) : -1;
        if (i < 0) throw new Error(`This run has no step "${step}". get_run lists its steps.`);
        lines = lines.filter((l) => l.stepIndex === i);
      }
      if (errors_only) lines = lines.filter((l) => l.level === "error");
      const out = lines.slice(-(tail ?? 200)).map((l) => l.text).join("\n");
      return text(out || "(no lines)");
    } catch (e) { return fail(e); }
  });

  server.registerTool("run_pipeline", {
    title: "Run a pipeline", description: "Start a run (a token at level run or full). from_step reruns from that step in the workspace the last run left. A pipeline that asks for confirmation needs confirmed: true, after the person said yes.",
    inputSchema: { pipeline: z.string(), from_step: z.string().optional(), confirmed: z.boolean().optional() },
    annotations: { destructiveHint: false, openWorldHint: true },
  }, async ({ pipeline, from_step, confirmed }) => {
    try {
      const t = await findPipeline(call, pipeline);
      const r = await call<{ buildId: string }>("/run-pipeline", { body: { target: t.id, fromStep: from_step, confirmed } });
      return text({ started: true, run_id: r.buildId, pipeline: t.appName, hint: "Follow it with get_run; read its log with get_run_log." });
    } catch (e) { return fail(e); }
  });

  server.registerTool("approve_run", {
    title: "Approve a waiting run", description: "Approve a run waiting at an approval gate, so it carries on.",
    inputSchema: { run_id: z.string() },
    annotations: { destructiveHint: false, openWorldHint: true },
  }, async ({ run_id }) => {
    try { return text(await call(`/builds/${encodeURIComponent(run_id)}/approve`, { body: {} })); } catch (e) { return fail(e); }
  });

  server.registerTool("abort_run", {
    title: "Abort a run", description: "Stop a run that is going, or reject one waiting at a gate.",
    inputSchema: { run_id: z.string() },
    annotations: { destructiveHint: true },
  }, async ({ run_id }) => {
    try { return text(await call(`/builds/${encodeURIComponent(run_id)}/abort`, { body: {} })); } catch (e) { return fail(e); }
  });

  server.registerTool("update_pipeline_yaml", {
    title: "Change a pipeline's YAML", description: "Replace a pipeline's YAML (a token at level full, and edit permission). It is checked first; a version of the old one is kept.",
    inputSchema: { pipeline: z.string(), yaml: z.string().min(1) },
    annotations: { destructiveHint: true },
  }, async ({ pipeline, yaml }) => {
    try {
      const t = await findPipeline(call, pipeline);
      if (!t.filePath) throw new Error("This token cannot see that pipeline's file.");
      try {
        const v = await call<any>("/config/validate", { body: { type: "yaml", content: yaml, path: t.filePath } });
        const problems = v?.errors ?? v?.problems ?? [];
        if (Array.isArray(problems) && problems.length) throw new Error(`Not saved. Problems: ${problems.map((p: any) => (typeof p === "string" ? p : p.message ?? JSON.stringify(p))).join("; ")}`);
      } catch (e) { if ((e as Error).message.startsWith("Not saved")) throw e; }
      await call("/config/save", { body: { type: "yaml", path: t.filePath, content: yaml } });
      return text({ saved: true, pipeline: t.appName });
    } catch (e) { return fail(e); }
  });

  server.registerTool("list_env", {
    title: "List a pipeline's variables", description: "The environment variables a pipeline gets, layer by layer (app, groups, pipeline). Secret values are never shown.",
    inputSchema: { pipeline: z.string() },
    annotations: { readOnlyHint: true },
  }, async ({ pipeline }) => {
    try {
      const t = await findPipeline(call, pipeline);
      const { layers } = await call<{ layers: { id: string; label: string; kind: string; editable: boolean; vars: { key: string; secret: boolean; value: string | null; description: string | null }[] }[] }>(`/env?pipeline=${encodeURIComponent(t.id)}`);
      return text(layers.map((l) => ({ layer: l.label, kind: l.kind, editable: l.editable, vars: l.vars.map((v) => ({ key: v.key, value: v.secret ? "[secret]" : v.value, description: v.description })) })));
    } catch (e) { return fail(e); }
  });

  server.registerTool("set_env_var", {
    title: "Set a pipeline variable", description: "Set (or add) a variable on the pipeline's own layer (a token at level full, and env permission). secret: true hides its value from now on.",
    inputSchema: { pipeline: z.string(), key: z.string().regex(/^[A-Za-z_][A-Za-z0-9_]*$/), value: z.string(), secret: z.boolean().optional(), description: z.string().optional() },
    annotations: { destructiveHint: true },
  }, async ({ pipeline, key, value, secret, description }) => {
    try {
      const t = await findPipeline(call, pipeline);
      const { layers } = await call<{ layers: { id: string; kind: string; editable: boolean }[] }>(`/env?pipeline=${encodeURIComponent(t.id)}`);
      const own = [...layers].reverse().find((l) => l.kind === "pipeline");
      if (!own) throw new Error("That pipeline has no variables layer of its own.");
      if (!own.editable) throw new Error("Not allowed: this token's person may not change that pipeline's variables.");
      await call("/env", { method: "PUT", body: { layer: own.id, key, value, secret: !!secret, description } });
      return text({ saved: true, key, secret: !!secret });
    } catch (e) { return fail(e); }
  });

  server.registerTool("list_docs", {
    title: "List the documentation", description: "EZPipeline's documentation pages (the YAML schema, guides, configuration).",
    annotations: { readOnlyHint: true },
  }, async () => {
    try {
      const files = fs.existsSync(DOCS_DIR) ? fs.readdirSync(DOCS_DIR).filter((f) => f.endsWith(".md")) : [];
      return text(files.length ? files : "No documentation on this server.");
    } catch (e) { return fail(e); }
  });

  server.registerTool("read_doc", {
    title: "Read a documentation page", description: "One page, e.g. pipeline-schema.md (the YAML reference).",
    inputSchema: { name: z.string() },
    annotations: { readOnlyHint: true },
  }, async ({ name }) => {
    try {
      const base = path.basename(name);
      if (!base.endsWith(".md")) throw new Error("A page is a .md file: list_docs names them.");
      const p = path.join(DOCS_DIR, base);
      if (!fs.existsSync(p)) throw new Error(`No page ${base}.`);
      return text(fs.readFileSync(p, "utf8"));
    } catch (e) { return fail(e); }
  });

  return server;
}

router.post("/mcp", authenticateToken, async (req, res) => {
  const auth = String(req.headers.authorization ?? "");
  const server = buildServer(loopback(auth));
  const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
  res.on("close", () => { void transport.close(); void server.close(); });
  try {
    await server.connect(transport);
    await transport.handleRequest(req, res, req.body);
  } catch (e: any) {
    if (!res.headersSent) res.status(500).json({ jsonrpc: "2.0", error: { code: -32603, message: e?.message ?? "Internal error" }, id: null });
  }
});

// Stateless: no stream to open and no session to end.
const noSession = (_req: unknown, res: any) => res.status(405).set("Allow", "POST").json({ jsonrpc: "2.0", error: { code: -32000, message: "Method not allowed: this server is stateless, POST only." }, id: null });
router.get("/mcp", noSession);
router.delete("/mcp", noSession);

export default router;
