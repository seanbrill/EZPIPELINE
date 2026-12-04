/**
 * Steps that ask a person, and the switch (2.2.0, designs f188 E1 and f189 E2).
 *
 *   type: approval      someone who may approve says yes (as before)
 *   type: confirm       type a phrase to go on            phrase: reset staging   (default: the pipeline's name)
 *   type: choice        pick an option                    question: …   options: [Drop and rebuild, Drop only, { label: Abort, stop: true }]
 *   type: mfa           a code from the person's authenticator app (or an email code)
 *   type: passkey       the person's passkey (Touch ID in the desktop app)
 *   type: switch        run one of several paths          value: ${{ steps.final-acknowledgement.answer }}
 *                                                         cases: { Drop and rebuild: [steps…], Drop only: [steps…] }
 *                                                         otherwise: stop | continue | [steps…]
 *
 * A gate pauses the run the way an approval always has, and the run goes on through the same
 * resume (EZPipelineController.passGate). Gates, switches and actions are top-level steps; a
 * switch's paths hold ordinary steps, with substeps as deep as they go.
 *
 * Only a person, signed in, answers a gate other than an approval a watch may pass: never an API
 * token, an agent or the assistant (routes: POST /builds/:id/answer).
 */

/** Steps a person answers: the run pauses at each. */
export const PERSON_GATES = ["approval", "confirm", "choice", "mfa", "passkey"] as const;
export type PersonGate = (typeof PERSON_GATES)[number];
/** Every type that is not a command: top level only, never with substeps of its own. */
export const SPECIAL_TYPES = new Set<string>([...PERSON_GATES, "action", "switch"]);

export const isPersonGate = (t: unknown): t is PersonGate => typeof t === "string" && (PERSON_GATES as readonly string[]).includes(t);

export interface ChoiceOption { label: string; stop: boolean }

interface GateStep {
  name?: unknown; id?: unknown; type?: unknown; phrase?: unknown; question?: unknown; options?: unknown;
  value?: unknown; cases?: unknown; otherwise?: unknown;
}

/** How a step is named in `${{ steps.<id>.answer }}`: its id, or its name in lower case with dashes. */
export function stepId(s: GateStep): string {
  if (typeof s.id === "string" && s.id.trim()) return s.id.trim();
  return String(s.name ?? "").toLowerCase().normalize("NFKD").replace(/[^\p{L}\p{N}]+/gu, "-").replace(/^-+|-+$/g, "");
}

/** A choice's options: text, or { label, stop }. Labels are trimmed; empty ones dropped. */
export function choiceOptions(s: GateStep): ChoiceOption[] {
  if (!Array.isArray(s.options)) return [];
  const out: ChoiceOption[] = [];
  for (const o of s.options) {
    if (typeof o === "string" || typeof o === "number") { const label = String(o).trim(); if (label) out.push({ label, stop: false }); continue; }
    if (o && typeof o === "object" && !Array.isArray(o)) {
      const r = o as Record<string, unknown>;
      const label = typeof r.label === "string" || typeof r.label === "number" ? String(r.label).trim() : "";
      if (label) out.push({ label, stop: r.stop === true });
    }
  }
  return out;
}

/** What a confirm gate asks to be typed. */
export function confirmPhrase(s: GateStep, pipelineName: string): string {
  return typeof s.phrase === "string" && s.phrase.trim() ? s.phrase.trim() : pipelineName.trim();
}

/** Letters must match; capitals and spaces at the ends do not count (f189 ①). */
export function phraseMatches(typed: unknown, phrase: string): boolean {
  if (typeof typed !== "string") return false;
  const norm = (x: string) => x.trim().replace(/\s+/g, " ").toLocaleLowerCase();
  return norm(typed) === norm(phrase) && phrase.trim() !== "";
}

/** A gate's description for the run page and a phone: what it asks, never anything secret. */
export function gateInfo(s: GateStep, pipelineName: string): Record<string, unknown> | undefined {
  switch (s.type) {
    case "confirm": return { phrase: confirmPhrase(s, pipelineName) };
    case "choice": return { id: stepId(s), question: typeof s.question === "string" ? s.question : undefined, options: choiceOptions(s) };
    case "switch": {
      const cases = casesOf(s);
      return {
        value: typeof s.value === "string" ? s.value : "",
        paths: Object.entries(cases).map(([when, steps]) => ({ when, steps: names(steps) })),
        otherwise: Array.isArray(s.otherwise) ? { steps: names(s.otherwise) } : s.otherwise === "continue" ? "continue" : "stop",
      };
    }
    default: return undefined;
  }
}

const names = (steps: unknown[]): string[] => steps.map((x) => String((x as { name?: unknown })?.name ?? ""));

/** A switch's paths: value → its steps. Only lists count. */
export function casesOf(s: GateStep): Record<string, unknown[]> {
  if (!s.cases || typeof s.cases !== "object" || Array.isArray(s.cases)) return {};
  const out: Record<string, unknown[]> = {};
  for (const [k, v] of Object.entries(s.cases as Record<string, unknown>)) if (Array.isArray(v)) out[k] = v;
  return out;
}

/**
 * `${{ steps.<id>.answer }}` and `${{ NAME }}`, filled in. A name nothing set is empty, so a
 * switch on it takes its otherwise.
 */
export function fill(template: string, answers: Record<string, string>, env: Record<string, string | undefined>): string {
  return template.replace(/\$\{\{\s*([^}]*?)\s*\}\}/g, (_, expr: string) => {
    const m = /^steps\.([^.\s]+)\.answer$/.exec(expr);
    if (m) return answers[m[1]] ?? "";
    if (/^[A-Za-z_][A-Za-z0-9_]*$/.test(expr)) return env[expr] ?? "";
    return "";
  });
}

/** The case it took (or "otherwise") and its steps; or otherwise with stop: the run stops here. */
export type Path = { taken: string; steps: unknown[]; stop?: undefined } | { taken: "otherwise"; stop: true; steps?: undefined };

/** Which path a switch takes for a value: the case that equals it (spaces at the ends aside), or otherwise. */
export function pickPath(s: GateStep, value: string): Path {
  const v = value.trim();
  for (const [when, steps] of Object.entries(casesOf(s))) if (when.trim() === v) return { taken: when, steps };
  if (Array.isArray(s.otherwise)) return { taken: "otherwise", steps: s.otherwise };
  if (s.otherwise === "continue") return { taken: "otherwise", steps: [] };
  return { taken: "otherwise", stop: true };
}

/** Choice answers as variables for the steps after them: EZP_ANSWER_FINAL_ACKNOWLEDGEMENT=Drop and rebuild. */
export function answerEnv(answers: Record<string, string>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [id, a] of Object.entries(answers)) {
    const key = `EZP_ANSWER_${id.toUpperCase().replace(/[^A-Z0-9]+/g, "_").replace(/^_+|_+$/g, "")}`;
    if (key !== "EZP_ANSWER_") out[key] = a;
  }
  return out;
}

/** Choice answers as a run recorded them (its approvals list), by the choice's id. */
export function answersOf(records: Array<{ answer?: unknown; id?: unknown }>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const r of records) if (typeof r.id === "string" && typeof r.answer === "string") out[r.id] = r.answer;
  return out;
}

/** Problems with a gate's or a switch's own fields (validateSteps checks where it is). */
export function gateProblems(s: GateStep, label: string): string[] {
  const out: string[] = [];
  if (s.type === "confirm" && s.phrase !== undefined && (typeof s.phrase !== "string" || !s.phrase.trim())) out.push(`${label}: phrase must be text to type`);
  if (s.type === "choice") {
    const opts = choiceOptions(s);
    if (!Array.isArray(s.options)) out.push(`${label}: a choice needs options, such as [Yes, { label: Abort, stop: true }]`);
    else if (opts.length < 2) out.push(`${label}: a choice needs at least two options`);
    const seen = new Set<string>();
    for (const o of opts) {
      if (seen.has(o.label.toLowerCase())) out.push(`${label}: the option "${o.label}" is there twice`);
      seen.add(o.label.toLowerCase());
    }
    if (opts.length && opts.every((o) => o.stop)) out.push(`${label}: every option stops the run; leave one that goes on`);
    if (s.question !== undefined && typeof s.question !== "string") out.push(`${label}: question must be text`);
  }
  if (s.type === "switch") {
    if (typeof s.value !== "string" || !s.value.trim()) out.push(`${label}: a switch needs a value to decide on, such as \${{ steps.<choice>.answer }}`);
    if (!s.cases || typeof s.cases !== "object" || Array.isArray(s.cases)) out.push(`${label}: a switch needs cases: each value it can be, with its steps`);
    else for (const [k, v] of Object.entries(s.cases as Record<string, unknown>)) if (!Array.isArray(v)) out.push(`${label}: the path for "${k}" must be a list of steps`);
    if (s.otherwise !== undefined && s.otherwise !== "stop" && s.otherwise !== "continue" && !Array.isArray(s.otherwise)) out.push(`${label}: otherwise is stop, continue, or a list of steps`);
  }
  if (s.id !== undefined && (typeof s.id !== "string" || !/^[A-Za-z0-9][A-Za-z0-9_-]*$/.test(s.id))) out.push(`${label}: id is letters, digits, - and _`);
  return out;
}

/** Choices a switch can name: the cases that no option of the choice it decides on could ever be. */
export function deadCases(steps: unknown[]): Array<{ at: number; when: string; choice: string }> {
  const out: Array<{ at: number; when: string; choice: string }> = [];
  const choices = new Map<string, string[]>();
  steps.forEach((raw, i) => {
    const s = raw as GateStep;
    if (!s || typeof s !== "object") return;
    if (s.type === "choice") choices.set(stepId(s), choiceOptions(s).filter((o) => !o.stop).map((o) => o.label));
    if (s.type === "switch" && typeof s.value === "string") {
      const m = /^\s*\$\{\{\s*steps\.([^.\s]+)\.answer\s*\}\}\s*$/.exec(s.value);
      const opts = m ? choices.get(m[1]) : undefined;
      if (opts) for (const when of Object.keys(casesOf(s))) if (!opts.includes(when.trim())) out.push({ at: i, when, choice: m![1] });
    }
  });
  return out;
}
