/**
 * What it takes to start a run (2.2.0, design f190 E3): a pipeline's `safety:`.
 *
 *   startedBy: person                 only a person pressing Run, in the app
 *   verify: [authenticator, passkey]  checked just before it starts
 *   typeToConfirm: reset staging      typed just before it starts
 *
 * Any of them means only a person starts it: an API token, an agent (MCP) and the assistant are
 * refused, and its watches and schedules hold (they say why, and cannot be turned on). The checks
 * are proofs from POST /pipelines/:id/proof, carried in the run request: this person, this
 * pipeline, 2 minutes, one run. Retry and Run again ask again.
 */
import type { Request } from "express";
import type { EZPIPELINEYAML } from "../controllers/EZPipelineController.js";
import { layersFor, readEnv } from "./EnvLayers.js";
import { useProofs, type Method } from "./signin.js";

type WithSafety = Pick<EZPIPELINEYAML, "safety" | "appName">;

/** Only a person may start it: any safety rule says so. */
export const needsPerson = (p: WithSafety | undefined | null): boolean =>
  !!p?.safety && (p.safety.startedBy === "person" || !!p.safety.verify?.length || !!p.safety.typeToConfirm);

/** A release pipeline: its name or id says release, or it is tagged prod. */
const isRelease = (p: Pick<EZPIPELINEYAML, "appName" | "id" | "environment">): boolean =>
  /release/i.test(`${p.appName ?? ""} ${p.id ?? ""}`) || /^prod(uction)?$/i.test(p.environment ?? "");

/** Does any layer a run reads (app-wide, each group, the pipeline) hold a secret variable? Only the marks are looked at, never a value. */
export const hasSecretVariables = (p: Pick<EZPIPELINEYAML, "id" | "appName" | "group" | "filePath">): boolean =>
  layersFor(p).some((l) => readEnv(l.envFile).some((v) => v.secret));

/**
 * Why a caller may not ask this pipeline to build another branch, or null when it may. Its
 * `safety.branch` decides when set. Unset, it is refused for a release pipeline and for one whose
 * runs can see a secret variable: a branch's code would run with every secret its steps receive.
 */
export function whyBranchRefused(p: Pick<EZPIPELINEYAML, "safety" | "appName" | "id" | "environment" | "group" | "filePath">): string | null {
  if (p.safety?.branch === "allow") return null;
  if (p.safety?.branch === "refuse") return "its safety settings refuse one";
  if (isRelease(p)) return "it is a release pipeline";
  if (hasSecretVariables(p)) return "it has secret variables";
  return null;
}

/** The checks a run of it needs, in the order the Run dialog asks them. */
export function checksFor(p: WithSafety): Method[] {
  const s = p.safety;
  if (!s) return [];
  return [...(s.verify ?? []).map((v) => (v === "authenticator" ? "mfa" : "passkey") as Method), ...(s.typeToConfirm ? ["phrase" as Method] : [])];
}

/** Why automation may not start it, for a watch's or a schedule's own line. */
export const heldBecause = (p: WithSafety) => `Held: ${p.appName} only starts from its Run button, by a person (its safety settings).`;

/** A branch name a checkout takes: no leading dash, no "..", no spaces or shell characters. */
export const validBranch = (b: string): boolean => /^[A-Za-z0-9_][A-Za-z0-9._\/+@-]{0,199}$/.test(b) && !b.includes("..") && !b.endsWith("/") && !b.endsWith(".lock");

/** Who sent this request: a person in the app, a token, an agent, or the assistant's Run it. */
export function viaOf(req: Request): "app" | "api" | "mcp" | "assistant" {
  const u = (req as Request & { user?: { viaToken?: unknown } }).user;
  if (u?.viaToken) return String(req.headers["x-ezp-via"] ?? "").toLowerCase() === "mcp" ? "mcp" : "api";
  return req.body?.via === "assistant" ? "assistant" : "app";
}

type Refusal = { status: number; body: Record<string, unknown> };

/**
 * Why a token, an agent or the assistant may not start it, or null. The run routes ask this
 * before "are you sure?": an agent told to get a yes first would ask the person for nothing.
 */
export function refuseAutomated(req: Request, p: WithSafety): Refusal | null {
  if (!needsPerson(p)) return null;
  const via = viaOf(req);
  if (via === "app") return null;
  const who = via === "mcp" ? "An agent" : via === "api" ? "An API token" : "The assistant";
  return { status: 403, body: { error: "person_only", message: `${who} cannot start ${p.appName}: only a person can, from its Run button.` } };
}

/** Why this request may not start a run of it, or null. Proofs it carries are used up when it may. */
export function refuseRun(req: Request, p: WithSafety & { id: string }): Refusal | null {
  if (!needsPerson(p)) return null;
  const automated = refuseAutomated(req, p);
  if (automated) return automated;
  const u = (req as Request & { user?: { id: number } }).user!;
  const missing = useProofs(u.id, p.id, req.body?.proofs, checksFor(p));
  if (missing.length) return { status: 403, body: { error: "verify_first", needs: missing, message: `${p.appName} asks you to verify it is you before it starts.` } };
  return null;
}
