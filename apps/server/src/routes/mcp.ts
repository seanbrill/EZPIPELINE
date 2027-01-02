/**
 * /api/mcp: EZPipeline as an MCP server for agents elsewhere (Phase 14, f174).
 *
 * Claude Code, Claude Desktop, Cursor, VS Code or anything that speaks MCP
 * over Streamable HTTP connects with a personal API token:
 *
 *   claude mcp add --transport http --scope user ezpipeline https://host/api/mcp \
 *     --header "Authorization: Bearer ezp_…"
 *
 * Stateless: each request gets its own server and transport, so nothing is
 * held between calls and any instance behind a proxy can answer.
 *
 * Every tool calls this server's own REST API over loopback WITH THE SAME
 * TOKEN, so an agent can do exactly what its token may, no more: the token's
 * grant (what it may do, area by area: services/tokenScopes.ts) and its
 * person's permissions on each pipeline are checked by the same code that
 * checks the web app, and every write lands in the audit log as that person.
 *
 * EVERYTHING THE API CAN DO (2.0.5, f177). Tools for the common work, and
 * api_reference + api_request for the rest: the reference lists exactly the
 * endpoints this token may call (from the same catalog the server checks), and
 * the request calls one. Tools the token cannot use are not listed at all.
 *
 * The older stdio server (services/MCPServer.ts) reads the database directly
 * and stays for local use by an admin.
 */
import { Router } from "express";
import fs from "fs";
import path from "path";
import { McpServer, type RegisteredTool } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { z } from "zod";
import { authenticateToken } from "../middleware/auth.js";
import { DOCS_DIR, PORT } from "../config/index.js";
import { runningVersion } from "../services/version.js";
import { needsPerson } from "../services/safety.js";
import type { Safety } from "../controllers/EZPipelineController.js";
import { allows, AREAS, endpointFor, endpointsFor, PRESETS, type AreaId, type Grant } from "../services/tokenScopes.js";
import { onRunEvent } from "../services/runEvents.js";
import { DatabaseService } from "../services/Database.js";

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
      throw new Error(r.status === 403 ? `Not allowed: ${why}` : why);
    }
    return data;
  };
}

const text = (v: unknown) => ({ content: [{ type: "text" as const, text: typeof v === "string" ? v : JSON.stringify(v, null, 2) }] });
const fail = (e: unknown) => ({ content: [{ type: "text" as const, text: `Error: ${(e as Error).message}` }], isError: true });

interface Target { id: string; appName: string; group?: string; environment?: string; description?: string; filePath?: string; steps?: { name: string; type?: string }[]; permissions?: Record<string, boolean>; requireConfirmation?: boolean; confirmMessage?: string; safety?: Safety }
interface Run { id: string; pipelineId: string; pipelineName: string; buildNumber: number; status: string; startTime: string; endTime?: string; duration?: number; triggeredBy?: string; error?: string; activeStep?: string; commitSha?: string; branch?: string; commits?: { shortSha: string; subject: string; author: string }[]; steps: { name: string; status: string; type?: string; duration?: number; failure?: { exitCode?: number | null; meaning?: string; lastLines?: string[] } }[] }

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

/** get_run's longest wait: under the minute many MCP clients give a call. */
const WAIT_MAX = 50;

/**
 * Until this run's status is no longer `was`, or `ms` go by: true when it changed. The run's
 * events are the ones webhooks and phone alerts hear (services/runEvents.ts). Who may see the
 * run was checked before, through the API.
 */
function waitForRun(id: string, was: string, ms: number): Promise<boolean> {
  return new Promise((resolve) => {
    let settled = false;
    let off: () => void = () => {};
    const done = (v: boolean) => { if (settled) return; settled = true; clearTimeout(timer); off(); resolve(v); };
    const timer = setTimeout(() => done(false), ms);
    off = onRunEvent((e) => { if (e.id === id && e.status !== was) done(true); });
    // It may have changed between reading it and listening.
    const now = (DatabaseService.getInstance().getDb().prepare("SELECT status FROM builds WHERE id = ?").get(id) as { status?: string } | undefined)?.status;
    if (now && now !== was) done(true);
  });
}

export const runSummary = (r: Run) => ({
  run_id: r.id, pipeline: r.pipelineName, pipeline_id: r.pipelineId, number: r.buildNumber, status: r.status,
  started: r.startTime, ended: r.endTime ?? null, duration_ms: r.duration ?? null, triggered_by: r.triggeredBy ?? null,
  waiting_at: r.status === "paused" ? r.activeStep ?? null : undefined,
  ...(r.branch ? { branch: r.branch } : {}),
  commit: r.commits?.[0] ? `${r.commits[0].shortSha} ${r.commits[0].subject}` : r.commitSha ?? null,
});

function buildServer(call: Call, grant: Grant): McpServer {
  const server = new McpServer({ name: "ezpipeline", version: runningVersion() }, {
    instructions: "EZPipeline runs CI/CD pipelines described in YAML. Find pipelines with list_pipelines, see runs with list_runs, read why one failed with get_run and get_run_log, start one with run_pipeline and follow it with get_run's wait_seconds; auto deploy with list_watches and set_watch. A program with an address of its own can be told instead: a webhook (POST /me/webhooks through api_request) posts when a run starts, waits at a gate, or finishes. For anything else the API can do, api_reference lists the endpoints this token may call and api_request calls one. What you can do is what the API token you connected with was granted, and never more than its person may.",
  });
  // A tool the token cannot use is not listed: an agent should not plan around something it will be refused.
  const gate = (area: AreaId | null, need: 1 | 2, t: RegisteredTool) => { if (area && !allows(grant, area, need)) t.disable(); return t; };

  gate(null, 1, server.registerTool("whoami", {
    title: "Who am I", description: "The person this connection acts as, and the EZPipeline version.",
    annotations: { readOnlyHint: true },
  }, async () => {
    try {
      const me = await call("/users/me");
      return text({ username: me.username, display_name: me.displayName, admin: me.isAdmin, version: runningVersion() });
    } catch (e) { return fail(e); }
  }));

  gate("pipelines", 1, server.registerTool("list_pipelines", {
    title: "List pipelines", description: "Every pipeline this token can see, with its group, environment and last run. Filter by group path or text.",
    inputSchema: { group: z.string().optional().describe("Only this group and the groups inside it, e.g. 'Clients/Acme'"), query: z.string().optional().describe("Text to match in the name, id or description") },
    annotations: { readOnlyHint: true },
  }, async ({ group, query }) => {
    try {
      const [{ targets }, { history }] = await Promise.all([call<{ targets: Target[] }>("/targets"), allows(grant, "runs", 1) ? call<{ history: Run[] }>("/builds/history") : Promise.resolve({ history: [] as Run[] })]);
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
  }));

  gate("pipelines", 1, server.registerTool("get_pipeline", {
    title: "Get a pipeline", description: "A pipeline's details and its YAML (when this token may read it).",
    inputSchema: { pipeline: z.string().describe("Pipeline id, or its name when unique") },
    annotations: { readOnlyHint: true },
  }, async ({ pipeline }) => {
    try {
      const t = await findPipeline(call, pipeline);
      let yaml: string | null = null;
      if (t.filePath) { try { yaml = (await call<{ content: string }>("/config/content", { body: { type: "yaml", path: t.filePath } })).content; } catch { yaml = null; } }
      return text({
        id: t.id, name: t.appName, group: t.group ?? "", environment: t.environment ?? null, description: t.description ?? null, steps: t.steps?.map((s) => s.name) ?? null, permissions: t.permissions ?? null,
        // What starting it takes: an agent says the first to the person, and does not try the second.
        asks_first: t.requireConfirmation ? (t.confirmMessage ?? "It asks to be confirmed before each run.") : null,
        only_a_person: needsPerson(t),
        yaml: yaml ?? "(not readable with this token)",
      });
    } catch (e) { return fail(e); }
  }));

  gate("runs", 1, server.registerTool("list_runs", {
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
  }));

  gate("runs", 1, server.registerTool("get_run", {
    title: "Get a run", description: "One run: its steps with their status and time, why a failed step failed, and its commits. To follow a run, pass wait_seconds: it answers as soon as the run starts waiting at a gate or finishes, or when the wait ends, so call it again until the status is success, failed or aborted, instead of asking every few seconds.",
    inputSchema: {
      run_id: z.string(),
      wait_seconds: z.number().int().min(1).max(WAIT_MAX).optional().describe(`Wait up to this long (at most ${WAIT_MAX}) for the run's status to change before answering. Only while it is running or waiting at a gate.`),
    },
    annotations: { readOnlyHint: true },
  }, async ({ run_id, wait_seconds }) => {
    try {
      const find = async () => (await call<{ history: Run[] }>("/builds/history")).history.find((x) => x.id === run_id);
      let r = await find();
      if (!r) throw new Error("No such run that this token can see.");
      let changed: boolean | undefined;
      if (wait_seconds && (r.status === "running" || r.status === "paused")) {
        const was = r.status;
        changed = await waitForRun(run_id, was, wait_seconds * 1000);
        r = (await find()) ?? r;
        changed = changed || r.status !== was;
      }
      return text({
        ...runSummary(r), ...(changed !== undefined ? { changed } : {}), error: r.error ?? null,
        steps: r.steps.filter((s) => s.type !== "action").map((s, i) => ({ n: i + 1, name: s.name, status: s.status, duration_ms: s.duration ?? null, ...(s.failure ? { failure: { exit_code: s.failure.exitCode ?? null, meaning: s.failure.meaning ?? null, last_lines: s.failure.lastLines?.slice(-10) ?? [] } } : {}) })),
        commits: r.commits ?? [],
      });
    } catch (e) { return fail(e); }
  }));

  gate("runs", 1, server.registerTool("get_run_log", {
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
  }));

  gate("runs", 2, server.registerTool("run_pipeline", {
    title: "Run a pipeline", description: "Start a run. from_step reruns from that step in the workspace the last run left. branch builds that branch instead of the pipeline's own (its steps get it as EZP_REPO_BRANCH, and the run shows it); a pipeline can refuse one, and release pipelines do unless their safety settings allow it. A pipeline that asks for confirmation (get_pipeline's asks_first says what it asks) needs confirmed: true, after the person said yes. One that only a person may start (only_a_person) is refused here: the person presses Run in EZPipeline.",
    inputSchema: { pipeline: z.string(), from_step: z.string().optional(), confirmed: z.boolean().optional(), branch: z.string().optional() },
    annotations: { destructiveHint: false, openWorldHint: true },
  }, async ({ pipeline, from_step, confirmed, branch }) => {
    try {
      const t = await findPipeline(call, pipeline);
      const r = await call<{ buildId: string }>("/run-pipeline", { body: { target: t.id, fromStep: from_step, confirmed, branch } });
      return text({ started: true, run_id: r.buildId, pipeline: t.appName, ...(branch ? { branch } : {}), hint: "Follow it with get_run and wait_seconds (it answers when the run waits at a gate or finishes); read its log with get_run_log." });
    } catch (e) { return fail(e); }
  }));

  gate("approvals", 2, server.registerTool("approve_run", {
    title: "Approve a waiting run", description: "Approve a run waiting at an approval gate, so it carries on.",
    inputSchema: { run_id: z.string() },
    annotations: { destructiveHint: false, openWorldHint: true },
  }, async ({ run_id }) => {
    try { return text(await call(`/builds/${encodeURIComponent(run_id)}/approve`, { body: {} })); } catch (e) { return fail(e); }
  }));

  gate("runs", 2, server.registerTool("abort_run", {
    title: "Abort a run", description: "Stop a run that is going, or reject one waiting at a gate.",
    inputSchema: { run_id: z.string() },
    annotations: { destructiveHint: true },
  }, async ({ run_id }) => {
    try { return text(await call(`/builds/${encodeURIComponent(run_id)}/abort`, { body: {} })); } catch (e) { return fail(e); }
  }));

  gate("pipelines", 2, server.registerTool("update_pipeline_yaml", {
    title: "Change a pipeline's YAML", description: "Replace a pipeline's YAML (needs edit permission on it). It is checked first; a version of the old one is kept.",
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
  }));

  gate("variables", 1, server.registerTool("list_env", {
    title: "List a pipeline's variables", description: "The environment variables a pipeline gets, layer by layer (app, groups, pipeline). Secret values are never shown.",
    inputSchema: { pipeline: z.string() },
    annotations: { readOnlyHint: true },
  }, async ({ pipeline }) => {
    try {
      const t = await findPipeline(call, pipeline);
      const { layers } = await call<{ layers: { id: string; label: string; kind: string; editable: boolean; vars: { key: string; secret: boolean; value: string | null; description: string | null }[] }[] }>(`/env?pipeline=${encodeURIComponent(t.id)}`);
      return text(layers.map((l) => ({ layer: l.label, kind: l.kind, editable: l.editable, vars: l.vars.map((v) => ({ key: v.key, value: v.secret ? "[secret]" : v.value, description: v.description })) })));
    } catch (e) { return fail(e); }
  }));

  gate("variables", 2, server.registerTool("set_env_var", {
    title: "Set a pipeline variable", description: "Set (or add) a variable on the pipeline's own layer (needs env permission on it). secret: true hides its value from now on.",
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
  }));

  gate("variables", 2, server.registerTool("describe_env_var", {
    title: "Describe a variable", description: "Change only a variable's description, on a pipeline's own layer, a group's, or the app-wide one (global: true). Say which with exactly one of pipeline, group or global. Its value and secret mark stay exactly as written and are never read, so this works on secrets too. An empty description removes it.",
    inputSchema: { pipeline: z.string().optional(), group: z.string().optional(), global: z.boolean().optional(), key: z.string().regex(/^[A-Za-z_][A-Za-z0-9_]*$/), description: z.string() },
    annotations: { idempotentHint: true },
  }, async ({ pipeline, group, global, key, description }) => {
    try {
      if ([pipeline, group, global || undefined].filter((x) => x !== undefined).length !== 1) throw new Error("Say which layer: exactly one of pipeline, group or global: true.");
      const layer = pipeline !== undefined ? `pipeline:${(await findPipeline(call, pipeline)).id}` : group !== undefined ? `group:${group}` : "global";
      await call("/env/description", { method: "PUT", body: { layer, key, description } });
      return text({ saved: true, key, description: description.trim() || null });
    } catch (e) { return fail(e); }
  }));

  gate(null, 1, server.registerTool("list_docs", {
    title: "List the documentation", description: "EZPipeline's documentation pages (the YAML schema, guides, configuration).",
    annotations: { readOnlyHint: true },
  }, async () => {
    try {
      const files = fs.existsSync(DOCS_DIR) ? fs.readdirSync(DOCS_DIR).filter((f) => f.endsWith(".md")) : [];
      return text(files.length ? files : "No documentation on this server.");
    } catch (e) { return fail(e); }
  }));

  gate(null, 1, server.registerTool("read_doc", {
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
  }));

  gate("pipelines", 1, server.registerTool("list_groups", {
    title: "List groups", description: "Every group: how many variables, files and git keys it holds, the branches its auto deploy follows, and whether you may change it.",
    annotations: { readOnlyHint: true },
  }, async () => {
    try {
      const { groups } = await call<{ groups: { group: string; empty: boolean; variables: number; files: number; watches: string[]; watchCount: number; credentials: number; canWrite: boolean }[] }>("/groups/summary");
      return text(groups.map((g) => ({ group: g.group, empty: g.empty, variables: g.variables, files: g.files, git_keys: g.credentials, watches: g.watchCount, watch_branches: g.watches, can_change: g.canWrite })));
    } catch (e) { return fail(e); }
  }));

  interface Watch { id: number; pipeline_target: string; group_path: string | null; repo_url: string; branch: string; poll_seconds: number; enabled: number; auto_approve: number; last_sha: string | null; last_checked_at: string | null; last_triggered_at: string | null; last_triggered_sha: string | null; last_error: string | null }
  const names = async () => (allows(grant, "pipelines", 1) ? new Map((await call<{ targets: Target[] }>("/targets")).targets.map((t) => [t.id, t])) : new Map<string, Target>());

  gate("automation", 1, server.registerTool("list_watches", {
    title: "List auto-deploy watches", description: "Each watch: the pipeline it runs, the repository and branch it follows, whether it is on, whether it passes approval gates by itself, and its last check, deploy and error.",
    inputSchema: { group: z.string().optional().describe("Only watches in this group and the groups inside it"), pipeline: z.string().optional().describe("Only this pipeline's (id or name)") },
    annotations: { readOnlyHint: true },
  }, async ({ group, pipeline }) => {
    try {
      const [{ watches }, byId] = await Promise.all([call<{ watches: Watch[] }>("/git-watches"), names()]);
      const only = pipeline ? (await findPipeline(call, pipeline)).id : null;
      const list = watches
        .filter((w) => !only || w.pipeline_target === only)
        .filter((w) => !group || (w.group_path ?? "") === group || (w.group_path ?? "").startsWith(`${group}/`))
        .map((w) => ({
          id: w.id, pipeline: byId.get(w.pipeline_target)?.appName ?? w.pipeline_target, pipeline_id: w.pipeline_target, group: w.group_path ?? "",
          repo: w.repo_url, branch: w.branch, enabled: !!w.enabled, auto_approve: !!w.auto_approve, poll_seconds: w.poll_seconds,
          seen_commit: w.last_sha?.slice(0, 7) ?? null, last_checked: w.last_checked_at, last_deployed: w.last_triggered_at, last_error: w.last_error,
        }));
      return text(list.length ? list : "No watches match.");
    } catch (e) { return fail(e); }
  }));

  gate("automation", 2, server.registerTool("set_watch", {
    title: "Change an auto-deploy watch", description: "Turn a watch on or off, or change its branch, how often it checks, or whether it passes approval gates by itself. A watch that has never checked (seen_commit null) records the branch's current commit on its first check and deploys nothing; after that, each new commit deploys. Changing the branch forgets the commit it saw.",
    inputSchema: {
      id: z.number().int().describe("The watch's id, from list_watches"),
      enabled: z.boolean().optional(), auto_approve: z.boolean().optional().describe("Pass approval gates on runs this watch starts. Ask the person first: it removes a deliberate pause."),
      branch: z.string().optional(), poll_seconds: z.number().int().min(15).optional(),
    },
    annotations: { destructiveHint: false, openWorldHint: true },
  }, async ({ id, enabled, auto_approve, branch, poll_seconds }) => {
    try {
      const body: Record<string, unknown> = {};
      if (enabled !== undefined) body.enabled = enabled;
      if (auto_approve !== undefined) body.autoApprove = auto_approve;
      if (branch !== undefined) body.branch = branch;
      if (poll_seconds !== undefined) body.pollSeconds = poll_seconds;
      if (!Object.keys(body).length) throw new Error("Say what to change: enabled, auto_approve, branch or poll_seconds.");
      await call(`/git-watches/${id}`, { method: "PATCH", body });
      return text({ saved: true, id, ...body });
    } catch (e) { return fail(e); }
  }));

  gate("automation", 1, server.registerTool("list_schedules", {
    title: "List schedules", description: "Pipelines that run on a timer: the cron expression, whether it is on, and its last and next run.",
    annotations: { readOnlyHint: true },
  }, async () => {
    try {
      const [{ schedules }, byId] = await Promise.all([call<{ schedules: { id: number; pipeline_target: string; cron_expression: string; enabled: number; last_run: string | null; next_run: string | null }[] }>("/schedules"), names()]);
      return text(schedules.length ? schedules.map((x) => ({ id: x.id, pipeline: byId.get(x.pipeline_target)?.appName ?? x.pipeline_target, pipeline_id: x.pipeline_target, cron: x.cron_expression, enabled: !!x.enabled, last_run: x.last_run, next_run: x.next_run })) : "No schedules.");
    } catch (e) { return fail(e); }
  }));

  gate("automation", 2, server.registerTool("set_schedule", {
    title: "Turn a schedule on or off", description: "Turn a schedule on or off (needs run permission on its pipeline).",
    inputSchema: { id: z.number().int(), enabled: z.boolean() },
    annotations: { destructiveHint: false, openWorldHint: true },
  }, async ({ id, enabled }) => {
    try { await call(`/schedules/${id}/toggle`, { method: "PATCH", body: { enabled } }); return text({ saved: true, id, enabled }); } catch (e) { return fail(e); }
  }));

  gate(null, 1, server.registerTool("api_reference", {
    title: "What else this token may call", description: "Every API endpoint this token may call, by area, with what each takes. Call one with api_request. Request and answer shapes in detail: read_doc api-reference.md.",
    inputSchema: { area: z.string().optional().describe(`One area: ${AREAS.map((a) => a.id).join(", ")}`), search: z.string().optional().describe("Text to find in the path or description") },
    annotations: { readOnlyHint: true },
  }, async ({ area, search }) => {
    try {
      const q = search?.toLowerCase();
      const list = endpointsFor(grant)
        .filter((e) => !area || e.area === area)
        .filter((e) => !q || `${e.path} ${e.desc}`.toLowerCase().includes(q));
      const lines: string[] = [];
      for (const a of [{ id: "always", label: "Any token" }, ...AREAS]) {
        const mine = list.filter((e) => e.area === a.id);
        if (!mine.length) continue;
        lines.push(`## ${a.label}`);
        for (const e of mine) lines.push(`${e.method.padEnd(6)} /api${e.path}  ${e.desc}${e.upload ? " (a multipart file upload: not through api_request)" : ""}`);
        lines.push("");
      }
      const missing = AREAS.filter((a) => !allows(grant, a.id, a.kind === "allow" ? 2 : 1)).map((a) => a.label);
      if (missing.length) lines.push(`Not granted to this token: ${missing.join(", ")}. The person who made it can change that in Settings.`);
      return text(lines.join("\n") || "Nothing matches.");
    } catch (e) { return fail(e); }
  }));

  gate(null, 1, server.registerTool("api_request", {
    title: "Call the API", description: "Call any endpoint this token may (api_reference lists them), as the token's person. path is under /api and may carry a query, e.g. /git-watches or /env?pipeline=<id>. The answer is the endpoint's JSON. Changes land in the audit log as the person; ask before anything destructive.",
    inputSchema: {
      method: z.enum(["GET", "POST", "PUT", "PATCH", "DELETE"]),
      path: z.string().min(1).describe("e.g. /git-watches/3 (the /api prefix is optional)"),
      body: z.record(z.string(), z.unknown()).optional().describe("The JSON body, for POST, PUT, PATCH and DELETE"),
    },
    annotations: { destructiveHint: true, openWorldHint: true },
  }, async ({ method, path: raw, body }) => {
    try {
      let p = raw.trim();
      if (!p.startsWith("/")) p = `/${p}`;
      if (p === "/api" || p.startsWith("/api/") || p.startsWith("/api?")) p = p.slice(4) || "/";
      const pathOnly = p.split("?")[0];
      if (pathOnly.split("/").some((seg) => seg === ".." || seg === ".")) throw new Error("A path cannot climb out of /api.");
      const e = endpointFor(method, `/api${pathOnly}`);
      if (!e) throw new Error(`There is no ${method} /api${pathOnly}. api_reference lists the endpoints.`);
      if (e.area === "never") throw new Error("No token may do that: passwords, sign-in codes, tokens, setup, the terminal and the assistant need the person, signed in.");
      if (pathOnly === "/mcp") throw new Error("That is this endpoint: call its tools instead.");
      if (e.upload) throw new Error("That endpoint takes a multipart file upload, which api_request cannot send.");
      const out = await call(p, { method, body: method === "GET" ? undefined : (body ?? {}) });
      const json = JSON.stringify(out, null, 2);
      return text(json.length > 100_000 ? `${json.slice(0, 100_000)}\n… (${json.length - 100_000} more characters; narrow the request)` : json);
    } catch (e) { return fail(e); }
  }));

  return server;
}

router.post("/mcp", authenticateToken, async (req, res) => {
  const auth = String(req.headers.authorization ?? "");
  // A token's grant; a signed-in session is its person, so everything they may.
  const grant: Grant = (req as any).user?.viaToken?.grant ?? PRESETS.find((p) => p.id === "full")!.grant;
  const server = buildServer(loopback(auth), grant);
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
