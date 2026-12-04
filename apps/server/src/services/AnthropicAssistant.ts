// The assistant's engine: the Anthropic API, called directly.
//
// WHAT THIS REPLACED. Until now the assistant was a Claude Code CLI process.
// ClaudeManager.ts npm-installed @anthropic-ai/claude-code into ai_sandbox,
// ran an interactive OAuth login through a python PTY bridge, then answered
// every message by spawning `node cli.js -p "<the message>"` and piping raw
// terminal output at the browser. Conversation state lived in a CLI session id
// that regularly collided, so a whole "self-healing" layer existed to notice
// the collision, mint a new id, and paste the previous answer back into the
// next prompt as "[CONTEXT RESTORATION]". That was the memory: a string, cut
// at 5000 characters, re-fed to a fresh process.
//
// None of that survives here, and none of it needs to. The conversation is an
// array in this process. Tools are function calls, not JSON-RPC to a
// subprocess. There is no install step, no login step, no session lock, and no
// terminal chrome to filter back out.
//
// WHY THIS IS STRICTLY SAFER, which matters because docs/ai-assistant.md sells
// safety as the feature. The CLI was spawned with --permission-mode
// bypassPermissions AND --dangerously-skip-permissions. Its cwd was ai_sandbox,
// but cwd is not a jail: Read and Bash take absolute paths, so the documented
// promises ("cannot traverse up to read system files", "read-only outside the
// sandbox") were enforced by nothing but the wording of a prompt. Here the
// model has no shell and no filesystem primitive at all. Every effect it can
// have on this machine is one of the tools defined below, and each one checks
// its own arguments. The promise is now kept by code rather than by hope.
//
// SDK TOOLS, NOT MCP - the one judgement call worth arguing about.
// MCPServer.ts already describes this capability surface, and it stays exactly
// as it is for external MCP clients. It is not the right transport here. MCP
// exists to cross a process boundary; the CLI was that boundary. Speaking
// JSON-RPC over a pipe to a second copy of our own controllers - with a second
// better-sqlite3 writer against the same file, which mcp-entry.ts already
// worries about in its comments - would buy latency and a process lifecycle
// and nothing else. So the tools below call ConfigController and
// EZPipelineController directly, in this process, synchronously.
//
// The cost of that choice is honest: two descriptions of the same capability
// can drift. Two guards are therefore duplicated here rather than imported,
// because they live inside MCPServer's switch statement and not in the
// controllers - the .env read block, and path containment. Both are tightened
// on the way (see containedPath). The fix that removes the duplication is
// to move those guards down into ConfigController so both surfaces inherit
// them; that file is not ours to edit and the change is in the handover notes.
//
// WHAT THE MODEL CANNOT DO HERE. MCPServer exposes sixteen tools. This
// assistant gets eleven. The rule is one sentence: every read-only tool, plus
// the three set/update tools, and nothing that deletes or starts a build. A
// chat box with no confirmation step should not be able to execute a rollback
// against production or delete a global resource on the strength of a sentence
// that could have come from a pasted log line. MCP clients keep the full set.
//
// propose_run (2.1.0) keeps that rule: it starts nothing. It puts a Run it
// button in the chat, and the person presses it or not; the run then records
// that it came from the assistant.

import Anthropic from "@anthropic-ai/sdk";
import * as fs from "fs";
import path from "path";
import { parse as parseYaml } from "yaml";
import { DOCS_DIR, PIPELINES_DIR } from "../config/index.js";
import { assertConfigFile, containedPath, isEnvFile } from "../config/pipelinePaths.js";
import { ConfigController } from "../controllers/ConfigController.js";
import EZPipelineController from "../controllers/EZPipelineController.js";
import Logger from "../controllers/Logger.js";
import { PermissionsService, type PermissionType } from "./PermissionsService.js";
import { BuildService } from "./BuildService.js";
import { needsPerson } from "./safety.js";

// ── Configuration ───────────────────────────────────────────────────────────

/**
 * Read lazily rather than at module load. config/index.js runs dotenv.config()
 * in its own module body, and while the import graph happens to order that
 * before this file today, a build tool that reorders modules would turn that
 * into a silent "no key configured" instead of a loud failure.
 */
function apiKey(): string | undefined {
    const key = process.env.ANTHROPIC_API_KEY?.trim();
    return key ? key : undefined;
}

/** Overridable so an operator can trade capability for cost without a rebuild. */
function model(): string {
    return process.env.ANTHROPIC_MODEL?.trim() || "claude-opus-5";
}

// A ceiling, not a target. Chat answers are short; this only exists so a
// pathological generation cannot run for ten minutes on someone's bill.
const MAX_TOKENS = 16000;

// Tool calls per user message. The loop below is a real agentic loop, so it
// needs a stop that does not depend on the model choosing to stop.
const MAX_TOOL_ROUNDS = 12;

// Kept turns per conversation. Trimming happens on turn boundaries only - see
// trimHistory for why an arbitrary slice is a 400 from the API.
const MAX_HISTORY_MESSAGES = 60;

// Sessions are held per socket. We cannot hook socket disconnect from here
// (that wiring lives in server.ts, which this task does not own), so idle
// expiry and an LRU cap stand in for it.
const SESSION_IDLE_MS = 2 * 60 * 60 * 1000;
const MAX_SESSIONS = 50;

type Emit = (event: string, data: unknown) => void;

interface Session {
    /** Whose conversation this is: every tool call is checked against their grants. */
    userId: number;
    history: Anthropic.MessageParam[];
    /** One in-flight request per socket. A second one would interleave into the same history. */
    busy: boolean;
    lastUsed: number;
    /** The request being streamed right now, so Stop can abort it. */
    stream: ReturnType<Anthropic["messages"]["stream"]> | null;
    /** Stop was pressed during this turn. Checked between requests and between tools. */
    stopRequested: boolean;
}

/** What the page is showing when a message is sent, so "this pipeline" means something. */
export interface AssistantContext {
    pipelineId?: string;
    runId?: string;
}

/**
 * A file the assistant changed, before and after, for the chat to show as a
 * diff. Sent only to the socket that asked, like everything else.
 */
interface FileChange {
    path: string;
    pipelineId?: string;
    pipeline?: string;
    before: string;
    after: string;
}

/** A run the assistant offers: the chat shows it with a Run it button; nothing has started. */
interface RunOffer {
    pipelineId: string;
    pipeline: string;
    group?: string;
    environment?: string;
    requireConfirmation: boolean;
    /** What "are you sure?" says (its confirmMessage): the card shows it above Run it. */
    confirmMessage?: string;
    fromStep?: string;
    reason?: string;
}

/** The shape every tool returns. Never an empty array, never a bare code. */
interface ToolOutcome {
    text: string;
    isError: boolean;
    change?: FileChange;
    offer?: RunOffer;
}

/** Past this, a file change is reported without its contents. */
const MAX_DIFF_CHARS = 120_000;

function ok(text: string): ToolOutcome {
    return { text, isError: false };
}

/**
 * Failure is always labelled. A tool that answered "[]" on failure would be
 * indistinguishable from a tool that answered "nothing matched", and the model
 * would confidently report the wrong one to the user.
 */
function fail(message: string): ToolOutcome {
    return { text: `Error: ${message}`, isError: true };
}

// ── Path containment ────────────────────────────────────────────────────────

/**
 * Resolves a caller-supplied relative path inside a directory, or throws.
 *
 * ConfigController does its own check with `fullPath.startsWith(this.rootDir)`,
 * which passes for a sibling directory sharing the prefix (".../pipelines-old"
 * starts with ".../pipelines"). That is a real hole, it is in a file this task
 * does not own, and it is in the handover notes. This function is the version
 * the assistant relies on: the separator is part of the comparison, absolute
 * paths are refused outright rather than silently re-rooted, and ".." is
 * refused before resolution so the rejection message can say what was wrong.
 */

// ── The tools ───────────────────────────────────────────────────────────────

interface AssistantTool {
    definition: Anthropic.Tool;
    run: (input: Record<string, unknown>, who: Caller) => Promise<ToolOutcome> | ToolOutcome;
}

/** The person the assistant is acting for. */
interface Caller { userId: number }

/**
 * The assistant can do for someone only what they could do themselves, on
 * the pipelines where they have "Use Claude". It used to check only that the
 * path was inside the pipelines folder, so "Use Claude" on one pipeline let
 * someone have it read and rewrite every other pipeline's YAML and env.
 */
function mayOnPipeline(who: Caller, pipelineId: string, flag: PermissionType): boolean {
    const p = PermissionsService.getInstance();
    return p.checkPermission(who.userId, pipelineId, flag) && p.checkPermission(who.userId, pipelineId, "useClaude");
}

/** The pipeline whose folder holds this absolute path, if any. */
function pipelineAt(full: string): { id: string; appName: string } | undefined {
    return (EZPipelineController.instance?.targets ?? []).find((t) => {
        if (!t.filePath) return false;
        const dir = path.dirname(t.filePath);
        return full === dir || full.startsWith(dir + path.sep);
    });
}

/**
 * Resolves a path for a tool and checks the caller may use it, or says why not.
 * A file outside every pipeline's folder (a group's env, say) is for admins,
 * as it is through the API.
 */
function authorisePath(who: Caller, rel: string, flags: PermissionType[]): string {
    const full = containedPath(PIPELINES_DIR, rel);
    const owner = pipelineAt(full);
    if (!owner) {
        if (PermissionsService.getInstance().isAdmin(who.userId)) return full;
        throw new Error(`"${rel}" is not inside a pipeline you can use with the assistant.`);
    }
    if (!flags.some((f) => mayOnPipeline(who, owner.id, f))) {
        throw new Error(`You do not have ${flags.map((f) => `"${f}"`).join(" or ")} with "Use Claude" on ${owner.appName}, so the assistant cannot do that for you.`);
    }
    return full;
}

/**
 * A tool call in a few words, for the chat's tool chip: the path, pipeline,
 * key or group it was about. Never a value: set_env_variable's value may be a
 * secret, and the chip is drawn on screen.
 */
function toolSummary(input: Record<string, unknown>): string {
    const s = (k: string) => (typeof input[k] === "string" ? String(input[k]).trim() : "");
    const key = s("key"), where = s("path") || s("pipelineId") || s("group") || s("name");
    if (key && where) return `${key} · ${where}`;
    return key || where;
}

/**
 * Input schemas are plain JSON Schema and are NOT marked `strict: true`.
 * Strict mode requires every property to be listed in `required`, which cannot
 * express get_build_history's optional group filter without splitting the tool
 * in two. Each run() validates its own arguments instead and explains what was
 * wrong, which the model can act on; a schema rejection it never sees, it
 * cannot.
 */
function buildTools(): AssistantTool[] {
    const config = () => ConfigController.getInstance();
    const pipelines = () => EZPipelineController.instance;

    const str = (input: Record<string, unknown>, key: string): string | undefined => {
        const value = input[key];
        return typeof value === "string" && value.trim() ? value.trim() : undefined;
    };

    return [
        {
            definition: {
                name: "list_pipelines",
                description: "List every pipeline, with its group, config file path and the status of its most recent build.",
                input_schema: { type: "object", properties: {} },
            },
            run: (_input, who) => {
                const targets = (pipelines()?.targets ?? []).filter((t) => mayOnPipeline(who, t.id, "view"));
                if (targets.length === 0) {
                    // Not "[]". The difference between "no pipelines exist" and
                    // "the lookup failed" is the whole reason this reads as a
                    // sentence.
                    return ok("There are no pipelines you can use with the assistant.");
                }
                const builds = pipelines()?.builds ?? [];
                const rows = targets.map((target) => {
                    const mine = builds.filter((b) => b.target === target.id);
                    const latest = mine[mine.length - 1];
                    return {
                        id: target.id,
                        appName: target.appName,
                        group: target.group || "General",
                        filePath: target.filePath,
                        lastBuildStatus: latest ? latest.status : "never run",
                        lastBuildStarted: latest ? latest.started : null,
                    };
                });
                return ok(JSON.stringify(rows, null, 2));
            },
        },

        {
            definition: {
                name: "read_yaml_config",
                description: "Read a pipeline configuration file. Paths are relative to the pipelines directory. Environment files cannot be read - use get_env_keys for those.",
                input_schema: {
                    type: "object",
                    properties: {
                        path: { type: "string", description: `Relative path, for example "MyGroup/my-app/pipeline.yaml".` },
                    },
                    required: ["path"],
                },
            },
            run: (input, who) => {
                const target = str(input, "path");
                if (!target) return fail(`"path" is required and must be a non-empty string.`);
                try {
                    // An allowlist: .env was blocked, but an SSH key, a .pem or
                    // a credentials.json sitting in the pipelines tree was not.
                    assertConfigFile(target);
                    const full = authorisePath(who, target, ["editYaml"]);
                    if (!fs.existsSync(full)) return fail(`No file at "${target}". Use list_pipelines to see the paths that exist.`);
                    if (fs.statSync(full).isDirectory()) return fail(`"${target}" is a directory, not a file.`);
                    return ok(fs.readFileSync(full, "utf-8"));
                } catch (e: any) {
                    return fail(e.message);
                }
            },
        },

        {
            definition: {
                name: "update_yaml_config",
                description: "Overwrite a pipeline YAML file. The content is parsed before it is written, so a syntax error is refused rather than saved. A timestamped backup of the previous version is kept.",
                input_schema: {
                    type: "object",
                    properties: {
                        path: { type: "string", description: "Relative path to a .yaml or .yml file." },
                        content: { type: "string", description: "The complete new file content." },
                    },
                    required: ["path", "content"],
                },
            },
            run: (input, who) => {
                const target = str(input, "path");
                const content = typeof input.content === "string" ? input.content : undefined;
                if (!target) return fail(`"path" is required and must be a non-empty string.`);
                if (content === undefined) return fail(`"content" is required and must be a string holding the whole file.`);
                // The write tool is restricted by extension. MCPServer's version
                // accepts any path, which makes a tool called update_yaml_config
                // able to overwrite a shell script.
                let full: string;
                try {
                    assertConfigFile(target);
                    full = authorisePath(who, target, ["editYaml"]);
                } catch (e: any) {
                    return fail(e.message);
                }
                try {
                    // MCPServer's description promises validation and its
                    // implementation does not do it. Here it is actually done,
                    // because a pipeline file that no longer parses takes the
                    // pipeline out of the list entirely.
                    parseYaml(content);
                } catch (e: any) {
                    return fail(`That YAML does not parse, so it was not written: ${e.message}`);
                }
                try {
                    // Read before the write, for the chat's diff. A file that
                    // is not there yet is a diff from nothing.
                    let before = "";
                    try { if (fs.existsSync(full)) before = fs.readFileSync(full, "utf-8"); } catch { /* the diff is a courtesy */ }
                    config().saveFileContent("yaml", target, content);
                    const owner = pipelineAt(full);
                    const small = before.length + content.length <= MAX_DIFF_CHARS;
                    return {
                        ...ok(`Wrote ${target}. The previous version was backed up first.`),
                        change: { path: target, pipelineId: owner?.id, pipeline: owner?.appName, before: small ? before : "", after: small ? content : "" },
                    };
                } catch (e: any) {
                    return fail(`Could not write ${target}: ${e.message}`);
                }
            },
        },

        {
            definition: {
                name: "get_env_keys",
                description: "List the variable NAMES in a pipeline .env file. Values are never returned by this or any other tool.",
                input_schema: {
                    type: "object",
                    properties: {
                        path: { type: "string", description: `Relative path to the .env file, for example "MyGroup/my-app/.env".` },
                    },
                    required: ["path"],
                },
            },
            run: (input, who) => {
                const target = str(input, "path");
                if (!target) return fail(`"path" is required and must be a non-empty string.`);
                try {
                    // Names alone: editYaml is enough, as with keysOnly in the API.
                    authorisePath(who, target, ["editEnv", "editYaml"]);
                    const keys = config().getEnvKeys(target);
                    if (keys.length === 0) return ok(`${target} exists but defines no variables.`);
                    return ok(`Variables defined in ${target} (names only):\n${keys.join("\n")}`);
                } catch (e: any) {
                    // "File not found" from ConfigController is a bare phrase.
                    // Say which file, so the answer the user sees is actionable.
                    if (e.message === "File not found") return fail(`There is no env file at "${target}".`);
                    return fail(e.message);
                }
            },
        },

        {
            definition: {
                name: "set_env_variable",
                description: "Set or update one variable in a pipeline .env file, creating the file if needed. The value is written but never read back or shown.",
                input_schema: {
                    type: "object",
                    properties: {
                        path: { type: "string", description: "Relative path to the .env file." },
                        key: { type: "string", description: "Variable name." },
                        value: { type: "string", description: "Variable value." },
                    },
                    required: ["path", "key", "value"],
                },
            },
            run: (input, who) => {
                const target = str(input, "path");
                const key = str(input, "key");
                const value = typeof input.value === "string" ? input.value : undefined;
                if (!target) return fail(`"path" is required and must be a non-empty string.`);
                if (!key) return fail(`"key" is required and must be a non-empty string.`);
                if (value === undefined) return fail(`"value" is required and must be a string.`);
                if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(key)) {
                    return fail(`"${key}" is not a valid variable name. Use letters, digits and underscores, starting with a letter or underscore.`);
                }
                // Without this, set_env_variable is an append-anything tool: it
                // would happily add a KEY=value line to a pipeline.yaml.
                if (!isEnvFile(target)) {
                    return fail(`This tool only writes environment files, and "${target}" is not one.`);
                }
                try {
                    authorisePath(who, target, ["editEnv"]);
                    let raw = "";
                    try {
                        raw = config().getFileContent("env", target);
                    } catch (e: any) {
                        // A missing file is the create case, not a failure.
                        if (e.message !== "File not found") throw e;
                    }
                    const lines = raw ? raw.split("\n") : [];
                    let found = false;
                    const updated = lines.map((line) => {
                        const trimmed = line.trim();
                        if (trimmed.startsWith(`${key}=`) || trimmed.startsWith(`export ${key}=`)) {
                            found = true;
                            return `${key}=${value}`;
                        }
                        return line;
                    });
                    if (!found) updated.push(`${key}=${value}`);
                    config().saveFileContent("env", target, updated.join("\n"));
                    // The confirmation deliberately does not echo the value.
                    return ok(`${found ? "Updated" : "Added"} ${key} in ${target}. The value is not shown back.`);
                } catch (e: any) {
                    return fail(`Could not set ${key} in ${target}: ${e.message}`);
                }
            },
        },

        {
            definition: {
                name: "get_global_env_keys",
                description: "List the NAMES of the global environment variables shared by every pipeline. Values are never returned.",
                input_schema: { type: "object", properties: {} },
            },
            run: (_input, who) => {
                if (!PermissionsService.getInstance().checkPermission(who.userId, "global-env", "view")) {
                    return fail(`You do not have "view" on the global environment.`);
                }
                try {
                    const keys = config().getGlobalEnvKeys();
                    if (keys.length === 0) return ok("No global environment variables are set.");
                    return ok(`Global variables (names only):\n${keys.join("\n")}`);
                } catch (e: any) {
                    return fail(`Could not read the global environment: ${e.message}`);
                }
            },
        },

        {
            definition: {
                name: "set_global_env_variable",
                description: "Set or update one global environment variable, available to every pipeline. The value is written but never read back or shown.",
                input_schema: {
                    type: "object",
                    properties: {
                        key: { type: "string", description: "Variable name." },
                        value: { type: "string", description: "Variable value." },
                    },
                    required: ["key", "value"],
                },
            },
            run: (input, who) => {
                const key = str(input, "key");
                const value = typeof input.value === "string" ? input.value : undefined;
                if (!PermissionsService.getInstance().checkPermission(who.userId, "global-env", "editEnv")) {
                    return fail(`You do not have "editEnv" on the global environment.`);
                }
                if (!key) return fail(`"key" is required and must be a non-empty string.`);
                if (value === undefined) return fail(`"value" is required and must be a string.`);
                if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(key)) {
                    return fail(`"${key}" is not a valid variable name.`);
                }
                try {
                    config().setGlobalEnvVariable(key, value);
                    return ok(`Set ${key} globally. It applies to every pipeline. The value is not shown back.`);
                } catch (e: any) {
                    return fail(`Could not set ${key}: ${e.message}`);
                }
            },
        },

        {
            definition: {
                name: "get_global_resources",
                description: "List the shared resource files (scripts, certificates, templates) available to every pipeline.",
                input_schema: { type: "object", properties: {} },
            },
            run: (_input, who) => {
                if (!PermissionsService.getInstance().isAdmin(who.userId)) {
                    return fail("Only an admin can see global resources.");
                }
                try {
                    const resources = config().getGlobalResources();
                    if (resources.length === 0) return ok("There are no global resources.");
                    return ok(JSON.stringify(resources, null, 2));
                } catch (e: any) {
                    return fail(`Could not list global resources: ${e.message}`);
                }
            },
        },

        {
            definition: {
                name: "list_documentation",
                description: "List the EZPIPELINE documentation files. This is the primary source of truth about how the product works.",
                input_schema: { type: "object", properties: {} },
            },
            run: () => {
                if (!fs.existsSync(DOCS_DIR)) {
                    return fail(`The documentation directory is missing from this install (expected at ${DOCS_DIR}).`);
                }
                const files = fs.readdirSync(DOCS_DIR).filter((f) => f.endsWith(".md"));
                if (files.length === 0) return ok("The documentation directory exists but contains no markdown files.");
                return ok(files.join("\n"));
            },
        },

        {
            definition: {
                name: "read_documentation",
                description: "Read one documentation file by name, for example pipeline-schema.md.",
                input_schema: {
                    type: "object",
                    properties: {
                        filename: { type: "string", description: "File name only, no directories." },
                    },
                    required: ["filename"],
                },
            },
            run: (input) => {
                const filename = str(input, "filename");
                if (!filename) return fail(`"filename" is required and must be a non-empty string.`);
                try {
                    const full = containedPath(DOCS_DIR, filename);
                    if (path.dirname(full) !== path.resolve(DOCS_DIR)) {
                        return fail("Give a file name only - the documentation is a flat directory.");
                    }
                    if (!fs.existsSync(full)) return fail(`There is no documentation file called "${filename}". Use list_documentation to see what exists.`);
                    return ok(fs.readFileSync(full, "utf-8"));
                } catch (e: any) {
                    return fail(e.message);
                }
            },
        },

        {
            definition: {
                name: "get_build_history",
                description: "Recent build history across all pipelines, newest first, optionally filtered to one group.",
                input_schema: {
                    type: "object",
                    properties: {
                        group: { type: "string", description: "Optional group name to filter by." },
                    },
                },
            },
            run: (input, who) => {
                const group = str(input, "group");
                try {
                    const history = (pipelines()?.getBuildHistory(group) ?? []).filter((entry: any) => mayOnPipeline(who, entry.pipelineId, "view"));
                    if (history.length === 0) {
                        return ok(group ? `No builds have been recorded for group "${group}".` : "No builds have been recorded yet.");
                    }
                    // Step arrays carry per-step logs and timings and can run to
                    // megabytes. The model needs the shape of the run, not the
                    // transcript, and a summarised step list keeps a routine
                    // question from consuming the context window.
                    const trimmed = history.map((entry) => ({
                        id: entry.id,
                        pipelineId: entry.pipelineId,
                        buildNumber: entry.buildNumber,
                        pipelineName: entry.pipelineName,
                        group: entry.group,
                        status: entry.status,
                        startTime: entry.startTime,
                        durationMs: entry.duration,
                        triggeredBy: entry.triggeredBy,
                        steps: (entry.steps ?? []).map((step: any) => ({
                            name: step?.name,
                            status: step?.status,
                            // Why it failed, when it did: short by design (see step-failure).
                            ...(step?.failure ? { failure: JSON.stringify(step.failure).slice(0, 1200) } : {}),
                        })),
                    }));
                    return ok(JSON.stringify(trimmed, null, 2));
                } catch (e: any) {
                    return fail(`Could not read build history: ${e.message}`);
                }
            },
        },

        {
            definition: {
                name: "propose_run",
                description: "Offer to run a pipeline. This starts nothing: the person sees a Run it button in the chat, with your reason, and starts the run themselves if they want to. Use it when they ask to run, re-run or deploy something, or when a run is the obvious next step. from_step re-runs from that step.",
                input_schema: {
                    type: "object",
                    properties: {
                        pipelineId: { type: "string", description: "The pipeline's id (from list_pipelines), or its exact name." },
                        from_step: { type: "string", description: "Optional: start at this step's name instead of the first." },
                        reason: { type: "string", description: "One short line on why, shown beside the button." },
                    },
                    required: ["pipelineId"],
                },
            },
            run: (input, who) => {
                const ref = str(input, "pipelineId");
                if (!ref) return fail(`"pipelineId" is required: the pipeline's id or its exact name.`);
                const t = (pipelines()?.targets ?? []).find((x) => x.id === ref) ?? (pipelines()?.targets ?? []).find((x) => x.appName === ref);
                if (!t) return fail(`No pipeline called "${ref}". Use list_pipelines for the ids.`);
                if (!mayOnPipeline(who, t.id, "run")) return fail(`You do not have "run" with "Use Claude" on ${t.appName ?? t.id}, so the assistant cannot offer to run it.`);
                // The server refuses the assistant's run of it: say so now, not after the person presses Run it.
                if (needsPerson(t)) return fail(`${t.appName} only starts from its Run button, pressed by a person (its safety settings), so the assistant cannot offer it. Tell the person to open it and press Run.`);
                const fromStep = str(input, "from_step");
                if (fromStep && !(t.steps ?? []).some((x: any) => x?.name === fromStep)) return fail(`${t.appName} has no step called "${fromStep}".`);
                const reason = str(input, "reason")?.slice(0, 200);
                return {
                    ...ok(`Offered: a Run it button for ${t.appName}${fromStep ? ` from "${fromStep}"` : ""} is in the chat. Nothing has started; the person decides. Do not say it is running.`),
                    offer: { pipelineId: t.id, pipeline: t.appName ?? t.id, group: t.group || undefined, environment: (t as any).environment, requireConfirmation: !!t.requireConfirmation, confirmMessage: t.requireConfirmation ? t.confirmMessage : undefined, fromStep, reason },
                };
            },
        },
    ];
}

// ── System prompt ───────────────────────────────────────────────────────────

/**
 * What used to be written to ai_sandbox/INSTRUCTIONS.md and then fetched by
 * telling the CLI "Read INSTRUCTIONS.md. Do not recite them." - a round trip
 * through the filesystem and a tool call, per session, to deliver a constant.
 * It is a constant, so it is a constant.
 */
const SYSTEM_PROMPT = `You are the assistant built into EZPIPELINE, a self-hosted CI/CD platform. You help the person running it inspect and edit pipelines, debug configuration, and understand the product.

## What you can and cannot do
You have no shell, no filesystem access and no network. The tools listed for you are your only capabilities. If someone asks to run a pipeline, use propose_run: it puts a Run it button in front of them, and they start it. You never start a run yourself, and never say one is running because you offered it. If someone asks for something no tool covers - deleting a pipeline, rolling back a release - say plainly that you cannot do it from here and name the part of the interface that can. Never claim an action succeeded unless a tool returned success.

## Secrets
You can see the NAMES of environment variables and you can set values. You can never read a value back, and no tool will give you one. Do not guess at a value, do not repeat a value the user typed at you, and do not write a value into a YAML file where it would be stored in plain text.

## Pipeline schema rules
- targetName is DEPRECATED. Identify a pipeline by its id (a UUID) and show its appName.
- Steps use "run" for shell commands. There is no "command" property.
- There is no "image" property.
- EZPIPELINE runs on Linux. Use shell: /bin/bash and bash syntax. Never PowerShell: echo, not Write-Host, and \${VAR}, not $env:VAR.
- Read the current file with read_yaml_config before you rewrite it, so you keep the fields you were not asked to change.
- pipeline-schema.md is the authority on all of this. Read it with read_documentation when a question turns on a detail.

## What is on screen
A message can begin with an <on_screen> note. EZPIPELINE writes it, not the person: it names the pipeline or run they have open, so "this pipeline" and "this run" have a meaning.

## Links
The chat renders Markdown. To send the person to a page, link to its path and it opens in the app: a pipeline is /pipelines/<id>, its steps /pipelines/<id>/steps, its saved versions /pipelines/<id>/versions, a run /runs/<run id>. Only use ids a tool or the on-screen note gave you.

## Working style
Answer the question that was asked, briefly. This is a technical audience looking at a small chat panel: no preamble, no summary of what you are about to do, no offering three follow-up tasks nobody requested. When you change a file, say which file and what changed.`;

// ── Streaming into a chat log ───────────────────────────────────────────────

/**
 * Batches token deltas into bubble-sized chunks.
 *
 * The client pushes every "claude-output" event into an array and renders each
 * entry as its own message bubble. Emitting per token would therefore produce
 * one bubble per token. Under the CLI the events were stdout chunks, which is
 * why it looked fine; the shape of the client is the constraint, not the API.
 *
 * So: flush on a paragraph break, which is where a bubble naturally ends; on a
 * sentence end once enough time has passed that a long paragraph would
 * otherwise look frozen; and on a hard character cap so a model that never
 * punctuates still streams. Rejected: a plain interval flush, which cuts
 * mid-word and reads worse than not streaming at all.
 *
 * The panel (v2) streams every delta instead, from "assistant-delta"; this
 * batched copy stays for anything still listening to claude-output.
 */
class OutputBatcher {
    private buffer = "";
    private lastFlush = Date.now();

    private static readonly HARD_CAP = 900;
    private static readonly SENTENCE_AFTER_MS = 1200;

    constructor(private readonly send: (chunk: string) => void) { }

    public push(delta: string): void {
        this.buffer += delta;

        const paragraph = this.buffer.lastIndexOf("\n\n");
        if (paragraph !== -1) {
            this.flushTo(paragraph + 2);
            return;
        }
        if (this.buffer.length >= OutputBatcher.HARD_CAP) {
            const line = this.buffer.lastIndexOf("\n");
            this.flushTo(line > 0 ? line + 1 : this.buffer.length);
            return;
        }
        if (Date.now() - this.lastFlush >= OutputBatcher.SENTENCE_AFTER_MS) {
            const sentence = this.lastSentenceEnd();
            if (sentence > 0) this.flushTo(sentence);
        }
    }

    public end(): void {
        this.flushTo(this.buffer.length);
    }

    /** Scanned backwards rather than matched with a lookahead regex: the "last
     *  occurrence" form of that regex backtracks across the whole buffer on
     *  every delta, which is thousands of times per answer. */
    private lastSentenceEnd(): number {
        for (let i = this.buffer.length - 2; i > 0; i--) {
            if (".!?".includes(this.buffer[i]) && /\s/.test(this.buffer[i + 1])) return i + 1;
        }
        return -1;
    }

    private flushTo(index: number): void {
        if (index <= 0) return;
        const chunk = this.buffer.slice(0, index);
        this.buffer = this.buffer.slice(index);
        this.lastFlush = Date.now();
        if (chunk.trim()) this.send(chunk);
    }
}

// ── The service ─────────────────────────────────────────────────────────────

export class AnthropicAssistant {
    private static singleton: AnthropicAssistant;

    private client: Anthropic | null = null;
    private readonly tools = buildTools();
    private readonly sessions = new Map<string, Session>();
    private readonly log = Logger.getInstance();

    private constructor() {
        this.log.info(`[Assistant] Anthropic API engine ready. Model ${model()}, ${this.tools.length} tools, API key ${apiKey() ? "configured" : "NOT configured"}.`);
    }

    public static getInstance(): AnthropicAssistant {
        if (!AnthropicAssistant.singleton) {
            AnthropicAssistant.singleton = new AnthropicAssistant();
        }
        return AnthropicAssistant.singleton;
    }

    // ── Status ──────────────────────────────────────────────────────────────

    public isConfigured(): boolean {
        return apiKey() !== undefined;
    }

    /**
     * The sentence shown to a person when there is no key. It names the
     * variable, the file and the restart, because "not configured" on its own
     * sends someone hunting through a settings screen that does not exist -
     * the key is deliberately server-side only and there is nowhere in the
     * interface to type it.
     */
    public missingKeyMessage(): string {
        return "The assistant has no Anthropic API key. Set ANTHROPIC_API_KEY in the .env file at the root of the EZPIPELINE install (see .env.example) and restart the server. The key is read on the server only - there is no field in this interface to enter it, by design.";
    }

    public status() {
        const configured = this.isConfigured();
        return {
            engine: "anthropic-api",
            configured,
            model: configured ? model() : null,
            message: configured ? null : this.missingKeyMessage(),
        };
    }

    // ── Session lifecycle ───────────────────────────────────────────────────

    public hasSession(socketId: string): boolean {
        this.sweep();
        return this.sessions.has(socketId);
    }

    /**
     * Called when the interface starts or restarts the agent. Deliberately
     * costs nothing: the old engine spent a whole API round trip asking the
     * model to produce a greeting the client then replaced with its own
     * "Agent Connected" banner anyway.
     */
    public start(socketId: string, userId: number, emit: Emit): void {
        this.sweep();
        this.stop(socketId, userId);
        this.sessions.set(socketId, AnthropicAssistant.newSession(userId));
        this.evictOldest();

        if (!this.isConfigured()) {
            emit("claude-error", this.missingKeyMessage());
        }
        // Emitted either way, including on the failure path: the client's
        // spinner only stops on this event, and a spinner that never stops is
        // a worse way to learn about a missing key than a red line saying so.
        emit("claude-init-complete", true);
    }

    public reset(socketId: string): void {
        const session = this.sessions.get(socketId);
        if (session) {
            session.stopRequested = true;
            session.stream?.abort();
        }
        this.sessions.delete(socketId);
    }

    /**
     * Stop the answer being written for this socket, if there is one. The
     * request is aborted at once; a tool already running finishes (a file write
     * cut in half is worse than one that happened), and the ones after it are
     * not run. Returns whether there was anything to stop.
     */
    public stop(socketId: string, userId: number): boolean {
        const session = this.sessions.get(socketId);
        if (!session || session.userId !== userId || !session.busy) return false;
        session.stopRequested = true;
        session.stream?.abort();
        return true;
    }

    private static newSession(userId: number): Session {
        return { userId, history: [], busy: false, lastUsed: Date.now(), stream: null, stopRequested: false };
    }

    /**
     * One line saying what the person is looking at, from ids the page sent.
     * Built here from the server's own records, never from text the client
     * wrote, and only for what this person may see.
     */
    private contextNote(userId: number, context?: AssistantContext): string | null {
        if (!context) return null;
        const who: Caller = { userId };
        const targets = EZPipelineController.instance?.targets ?? [];
        const describe = (t: (typeof targets)[number]) => {
            const rel = t.filePath ? path.relative(PIPELINES_DIR, t.filePath).split(path.sep).join("/") : undefined;
            return `"${t.appName}" (id ${t.id}${t.group ? `, group ${t.group}` : ""}${rel ? `, file ${rel}` : ""})`;
        };
        if (typeof context.runId === "string" && context.runId) {
            try {
                const row = BuildService.getInstance().getBuild(context.runId) as { target?: string; status?: string; build_number?: number } | undefined;
                const t = row?.target ? targets.find((x) => x.id === row.target) : undefined;
                if (row && t && mayOnPipeline(who, t.id, "view")) {
                    return `The person is looking at run #${row.build_number ?? "?"} of the pipeline ${describe(t)}, which is ${row.status ?? "unknown"}. "This run" means that one, and "this pipeline" means its pipeline. Use get_build_history to read it.`;
                }
            } catch { /* no context is better than a wrong one */ }
        }
        if (typeof context.pipelineId === "string" && context.pipelineId) {
            const t = targets.find((x) => x.id === context.pipelineId);
            if (t && mayOnPipeline(who, t.id, "view")) {
                return `The person has the pipeline ${describe(t)} open. "This pipeline" means that one.`;
            }
        }
        return null;
    }

    private sweep(): void {
        const cutoff = Date.now() - SESSION_IDLE_MS;
        for (const [id, session] of this.sessions) {
            if (session.lastUsed < cutoff && !session.busy) this.sessions.delete(id);
        }
    }

    private evictOldest(): void {
        while (this.sessions.size > MAX_SESSIONS) {
            let oldestId: string | null = null;
            let oldestAt = Infinity;
            for (const [id, session] of this.sessions) {
                if (!session.busy && session.lastUsed < oldestAt) {
                    oldestAt = session.lastUsed;
                    oldestId = id;
                }
            }
            if (!oldestId) return;
            this.sessions.delete(oldestId);
        }
    }

    /**
     * Drops the oldest turns once a conversation gets long, but only at a
     * boundary where the surviving history still starts with a plain user
     * turn. Slicing at an arbitrary index can leave a tool_result whose
     * matching tool_use has been dropped, and the API rejects that with a 400 -
     * the conversation would break permanently, mid-chat, for one person only.
     */
    private trimHistory(session: Session): void {
        if (session.history.length <= MAX_HISTORY_MESSAGES) return;

        let cut = session.history.length - MAX_HISTORY_MESSAGES;
        while (cut < session.history.length && !AnthropicAssistant.isPlainUserTurn(session.history[cut])) {
            cut++;
        }
        // If no safe boundary exists, keep the whole thing. Being over the soft
        // cap costs tokens; a 400 costs the conversation.
        if (cut >= session.history.length) return;
        session.history = session.history.slice(cut);
    }

    private static isPlainUserTurn(message: Anthropic.MessageParam): boolean {
        if (message.role !== "user") return false;
        if (typeof message.content === "string") return true;
        return !message.content.some((block) => block.type === "tool_result");
    }

    // ── The turn ────────────────────────────────────────────────────────────

    /**
     * Runs one user message to completion, streaming as it goes.
     *
     * Resolves rather than throws: every failure path has already been reported
     * to the person over the socket, and the HTTP caller has long since
     * returned 202.
     */
    public async send(socketId: string, userId: number, input: string, emit: Emit, context?: AssistantContext): Promise<void> {
        const text = typeof input === "string" ? input.trim() : "";
        if (!text) {
            emit("claude-error", "That message was empty, so nothing was sent.");
            return;
        }
        if (!this.isConfigured()) {
            emit("claude-error", this.missingKeyMessage());
            return;
        }

        this.sweep();
        let session = this.sessions.get(socketId);
        if (!session) {
            // Lazily created. The client only calls spawn from its setup
            // screen, so a browser that reconnects mid-conversation would
            // otherwise be told it has no session for a chat box it is
            // looking at.
            session = AnthropicAssistant.newSession(userId);
            this.sessions.set(socketId, session);
            this.evictOldest();
        }
        // A conversation acts for the person who started it, and nobody else
        // can speak into it.
        if (session.userId !== userId) {
            emit("claude-error", "This conversation belongs to someone else. Restart the assistant.");
            return;
        }
        if (session.busy) {
            emit("claude-error", "The assistant is still answering the previous message. Wait for it to finish before sending another.");
            return;
        }

        session.busy = true;
        session.stopRequested = false;
        session.lastUsed = Date.now();
        // What is on screen goes in as its own block before the message, so
        // the transcript the model reads says which pipeline was meant.
        const note = this.contextNote(userId, context);
        session.history.push({
            role: "user",
            content: note ? [{ type: "text", text: `<on_screen>${note}</on_screen>` }, { type: "text", text }] : text,
        });
        this.trimHistory(session);

        const batcher = new OutputBatcher((chunk) => emit("claude-output", chunk));

        try {
            await this.runLoop(session, batcher, emit);
        } catch (e: unknown) {
            batcher.end();
            emit("claude-error", this.describe(e));
            // The failed turn is removed rather than left in place. A history
            // ending in a user message with no assistant reply is valid to
            // send again, but it would silently re-ask the failed question on
            // the next message and bill for it twice.
            this.rollbackToLastUserTurn(session);
        } finally {
            session.busy = false;
            session.stream = null;
            session.stopRequested = false;
            session.lastUsed = Date.now();
            // The client stops its typing indicator on output or on error, and
            // clears any "restarting" state on exit. Emitting exit here keeps
            // the indicator honest even when a turn produced no text at all.
            emit("claude-exit", 0);
        }
    }

    private async runLoop(session: Session, batcher: OutputBatcher, emit: Emit): Promise<void> {
        const client = this.getClient();
        const definitions = this.tools.map((tool) => tool.definition);

        for (let round = 0; round < MAX_TOOL_ROUNDS; round++) {
            if (session.stopRequested) return this.stopped(session, batcher, emit, "");
            const stream = client.messages.stream({
                model: model(),
                max_tokens: MAX_TOKENS,
                // Adaptive is the default on this model family; naming it makes
                // the intent survive a model change. display is left at its
                // default of omitted: the client renders every emitted chunk as
                // a chat bubble, so streaming a reasoning summary there would
                // read as the assistant talking to itself.
                thinking: { type: "adaptive" },
                output_config: { effort: "high" },
                system: [
                    {
                        type: "text",
                        text: SYSTEM_PROMPT,
                        // Tools render before system, so one breakpoint here
                        // caches both. Every turn of every conversation repeats
                        // this exact prefix, which is the case caching exists
                        // for.
                        cache_control: { type: "ephemeral" },
                    },
                ],
                tools: definitions,
                // A copy, not the live array. The SDK serialises the body
                // before this call returns, so passing the original works
                // today - but this loop appends to session.history while the
                // request is still in flight, and handing a mutable array to
                // an in-flight request stays correct only until some SDK
                // release makes the body lazy.
                messages: [...session.history],
            });

            session.stream = stream;
            // Every delta goes out as it arrives (assistant-delta) for the
            // panel, which draws them as one growing answer; claude-output
            // stays batched for anything still listening to it.
            let partial = "";
            stream.on("text", (delta) => {
                partial += delta;
                batcher.push(delta);
                emit("assistant-delta", delta);
            });

            let message: Anthropic.Message;
            try {
                message = await stream.finalMessage();
            } catch (e: unknown) {
                if (session.stopRequested || e instanceof Anthropic.APIUserAbortError) return this.stopped(session, batcher, emit, partial);
                throw e;
            } finally {
                session.stream = null;
            }
            session.history.push({ role: "assistant", content: message.content });

            if (message.stop_reason === "refusal") {
                batcher.end();
                const detail = message.stop_details?.explanation;
                emit("claude-error", `The model declined to answer that${detail ? `: ${detail}` : "."}`);
                return;
            }

            if (message.stop_reason === "max_tokens") {
                batcher.end();
                emit("claude-error", "The answer hit its length limit and was cut off. Ask for a narrower slice of it.");
                return;
            }

            // A server-side tool paused the turn. Nothing to execute: send the
            // conversation straight back to continue it.
            if (message.stop_reason === "pause_turn") continue;

            if (message.stop_reason !== "tool_use") {
                batcher.end();
                return;
            }

            const calls = message.content.filter(
                (block): block is Anthropic.ToolUseBlock => block.type === "tool_use",
            );

            // Paragraph-flush the prose written before the tool calls, so the
            // "running list_pipelines" line does not land in the middle of it.
            batcher.end();

            const results: Anthropic.ToolResultBlockParam[] = [];
            for (const call of calls) {
                // Every call needs a result, or the next request is a 400, so
                // the ones after Stop are answered as not run.
                if (session.stopRequested) {
                    results.push({ type: "tool_result", tool_use_id: call.id, content: "Not run: the person stopped the assistant before this step.", is_error: true });
                    continue;
                }
                // Grey, so the client's own log-line styling picks it up and it
                // reads as machinery rather than as the assistant speaking.
                emit("claude-output", `\u001b[90m› ${call.name}\u001b[0m`);
                const input = (call.input && typeof call.input === "object" ? call.input : {}) as Record<string, unknown>;
                emit("assistant-tool", { id: call.id, name: call.name, summary: toolSummary(input), state: "running" });
                const outcome = await this.runTool(call, { userId: session.userId });
                emit("assistant-tool", {
                    id: call.id, name: call.name, summary: toolSummary(input),
                    state: outcome.isError ? "error" : "ok",
                    detail: outcome.text.length > 600 ? `${outcome.text.slice(0, 600)}…` : outcome.text,
                });
                if (outcome.change) emit("assistant-diff", { id: call.id, ...outcome.change });
                if (outcome.offer) emit("assistant-run", { id: call.id, ...outcome.offer });
                results.push({
                    type: "tool_result",
                    tool_use_id: call.id,
                    content: outcome.text,
                    is_error: outcome.isError,
                });
            }

            // All results in ONE user message. Splitting them across messages
            // teaches the model to stop calling tools in parallel.
            session.history.push({ role: "user", content: results });
            this.trimHistory(session);
        }

        batcher.end();
        emit("claude-error", `The assistant used its ${MAX_TOOL_ROUNDS} tool calls for this message without finishing. Ask for one step at a time.`);
    }

    /**
     * Ends a turn the person stopped. The history is left so the next message
     * can follow it: an assistant turn closes it, holding whatever had been
     * written, so the model knows where it was cut off.
     */
    private stopped(session: Session, batcher: OutputBatcher, emit: Emit, partial: string): void {
        batcher.end();
        session.history.push({
            role: "assistant",
            content: partial.trim() ? `${partial.trimEnd()}\n\n[Stopped here by the person.]` : "[Stopped by the person before answering.]",
        });
        emit("assistant-stopped", true);
    }

    private async runTool(call: Anthropic.ToolUseBlock, who: Caller): Promise<ToolOutcome> {
        const tool = this.tools.find((candidate) => candidate.definition.name === call.name);
        if (!tool) {
            // Unreachable unless a definition and the table disagree, which is
            // exactly the bug worth naming out loud rather than answering "[]".
            this.log.error(`[Assistant] Model called unknown tool "${call.name}"`);
            return fail(`There is no tool called "${call.name}".`);
        }
        this.log.info(`[Assistant] Tool ${call.name}`);
        try {
            const input = (call.input && typeof call.input === "object" ? call.input : {}) as Record<string, unknown>;
            return await tool.run(input, who);
        } catch (e: any) {
            // A throwing tool must still return a result block, or the next
            // request is missing a tool_result and the API rejects the whole
            // conversation.
            this.log.error(`[Assistant] Tool ${call.name} threw`, e);
            return fail(`${call.name} failed: ${e?.message ?? "unknown error"}`);
        }
    }

    private rollbackToLastUserTurn(session: Session): void {
        while (session.history.length > 0) {
            const last = session.history[session.history.length - 1];
            session.history.pop();
            if (AnthropicAssistant.isPlainUserTurn(last)) return;
        }
    }

    private getClient(): Anthropic {
        // Built once and reused so the SDK's connection pooling and retries
        // apply across turns. Never logged, never returned, never sent to the
        // client: the key exists only inside this object.
        if (!this.client) {
            this.client = new Anthropic({ apiKey: apiKey() });
        }
        return this.client;
    }

    /**
     * Turns an SDK error into a sentence a person can act on. The typed classes
     * are checked most specific first; string matching on error text is how
     * this stops working after an SDK upgrade.
     */
    private describe(e: unknown): string {
        if (e instanceof Anthropic.AuthenticationError) {
            return "The Anthropic API rejected the configured key. Check ANTHROPIC_API_KEY in the server .env file.";
        }
        if (e instanceof Anthropic.PermissionDeniedError) {
            return "The configured Anthropic API key is not allowed to use this model. Check the key's permissions, or set ANTHROPIC_MODEL to a model it can reach.";
        }
        if (e instanceof Anthropic.RateLimitError) {
            return "The Anthropic API is rate limiting this key. Wait a moment and send the message again.";
        }
        if (e instanceof Anthropic.NotFoundError) {
            return `The Anthropic API does not recognise the model "${model()}". Check ANTHROPIC_MODEL in the server .env file.`;
        }
        if (e instanceof Anthropic.BadRequestError) {
            // Worth surfacing verbatim: it is nearly always our request that is
            // wrong, and hiding it behind "something went wrong" makes it
            // undebuggable from the interface.
            this.log.error(`[Assistant] Bad request to the Anthropic API: ${e.message}`);
            return `The assistant sent a request the Anthropic API refused: ${e.message}`;
        }
        if (e instanceof Anthropic.APIConnectionError) {
            return "Could not reach the Anthropic API. Check this server's outbound network access.";
        }
        if (e instanceof Anthropic.APIError) {
            this.log.error(`[Assistant] Anthropic API error ${e.status}: ${e.message}`);
            return `The Anthropic API returned an error (${e.status}): ${e.message}`;
        }
        const message = e instanceof Error ? e.message : String(e);
        this.log.error(`[Assistant] Unexpected failure: ${message}`);
        return `The assistant failed: ${message}`;
    }
}
