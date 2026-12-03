// Stop, in the assistant: whatever moment it is pressed, the conversation it
// leaves can still be sent to the API (every tool call has its result, roles
// alternate), and nothing after Stop runs. The API itself is faked.
import { test, describe, before } from "node:test";
import assert from "node:assert/strict";
import fs from "fs";
import os from "os";
import path from "path";
import Anthropic from "@anthropic-ai/sdk";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "ezp-assistant-"));
process.env.EZP_DATA_DIR = tmp;
process.env.ANTHROPIC_API_KEY = "test-key-not-real";

type Body = { messages: Anthropic.MessageParam[] };
type Script = (s: FakeStream) => void;

class FakeStream {
  private onText: ((d: string) => void) | null = null;
  private settle!: { resolve: (m: Anthropic.Message) => void; reject: (e: unknown) => void };
  private readonly done: Promise<Anthropic.Message>;
  constructor(script: Script) {
    this.done = new Promise((resolve, reject) => { this.settle = { resolve, reject }; });
    queueMicrotask(() => script(this));
  }
  on(event: string, cb: (d: string) => void) { if (event === "text") this.onText = cb; return this; }
  text(d: string) { this.onText?.(d); }
  finish(content: unknown[], stop_reason: string) {
    this.settle.resolve({ id: "msg", type: "message", role: "assistant", model: "fake", content, stop_reason, stop_details: null, usage: {} } as unknown as Anthropic.Message);
  }
  finalMessage() { return this.done; }
  abort() { this.settle.reject(new Anthropic.APIUserAbortError()); }
}

let AnthropicAssistant: typeof import("../src/services/AnthropicAssistant.js").AnthropicAssistant;
const bodies: Body[] = [];
let scripts: Script[] = [];

function fresh() {
  const a = AnthropicAssistant.getInstance();
  bodies.length = 0;
  (a as any).client = {
    messages: {
      stream: (body: Body) => {
        bodies.push(structuredClone(body));
        const next = scripts.shift();
        assert.ok(next, "a request nobody expected was sent");
        return new FakeStream(next);
      },
    },
  };
  return a;
}

/** Valid to send: starts with a user turn, roles alternate, every tool_use answered in the next turn. */
function assertSendable(history: Anthropic.MessageParam[]) {
  assert.equal(history[0]?.role, "user");
  for (let i = 1; i < history.length; i++) assert.notEqual(history[i].role, history[i - 1].role, `turn ${i} repeats ${history[i].role}`);
  history.forEach((m, i) => {
    if (m.role !== "assistant" || typeof m.content === "string") return;
    const ids = m.content.filter((b) => b.type === "tool_use").map((b) => (b as Anthropic.ToolUseBlock).id);
    if (!ids.length) return;
    const next = history[i + 1];
    assert.ok(next && typeof next.content !== "string", "tool calls with no results after them");
    const answered = (next.content as Anthropic.ContentBlockParam[]).filter((b) => b.type === "tool_result").map((b) => (b as Anthropic.ToolResultBlockParam).tool_use_id);
    assert.deepEqual(answered.sort(), ids.sort());
  });
}

before(async () => {
  ({ AnthropicAssistant } = await import("../src/services/AnthropicAssistant.js"));
});

describe("assistant stop", () => {
  test("Stop while it writes keeps what was written and the next message follows on", async () => {
    const a = fresh();
    const events: [string, unknown][] = [];
    scripts = [(s) => { s.text("Here is "); s.text("the plan"); queueMicrotask(() => a.stop("sock-1", 7)); }];
    await a.send("sock-1", 7, "make a plan", (e, d) => events.push([e, d]));

    assert.deepEqual(events.filter(([e]) => e === "assistant-delta").map(([, d]) => d), ["Here is ", "the plan"]);
    assert.ok(events.some(([e]) => e === "assistant-stopped"));
    assert.ok(!events.some(([e]) => e === "claude-error"), "a stop is not an error");
    const history = (a as any).sessions.get("sock-1").history as Anthropic.MessageParam[];
    assert.equal(history.length, 2);
    assert.match(String(history[1].content), /^Here is the plan\n\n\[Stopped here by the person\.\]$/);

    scripts = [(s) => { s.text("Sure."); s.finish([{ type: "text", text: "Sure." }], "end_turn"); }];
    await a.send("sock-1", 7, "go on", () => {});
    assert.equal(bodies.length, 2);
    assertSendable(bodies[1].messages);
    assert.equal(bodies[1].messages.length, 3);
  });

  test("Stop during a tool lets that tool finish and answers the rest as not run", async () => {
    const a = fresh();
    const events: [string, any][] = [];
    scripts = [(s) => s.finish([
      { type: "tool_use", id: "t1", name: "list_pipelines", input: {} },
      { type: "tool_use", id: "t2", name: "list_pipelines", input: {} },
    ], "tool_use")];
    await a.send("sock-2", 7, "what pipelines are there", (e, d) => {
      events.push([e, d]);
      if (e === "assistant-tool" && d.id === "t1" && d.state === "running") a.stop("sock-2", 7);
    });

    assert.equal(bodies.length, 1, "no request after Stop");
    const tools = events.filter(([e]) => e === "assistant-tool").map(([, d]) => `${d.id}:${d.state}`);
    assert.deepEqual(tools, ["t1:running", "t1:ok"]);
    const history = (a as any).sessions.get("sock-2").history as Anthropic.MessageParam[];
    assertSendable(history);
    const results = history[2].content as Anthropic.ToolResultBlockParam[];
    assert.equal(results[1].is_error, true);
    assert.match(String(results[1].content), /Not run/);
    assert.equal(history[3].role, "assistant");
  });

  test("Stop when nothing is running, or from someone else, does nothing", async () => {
    const a = fresh();
    assert.equal(a.stop("nobody", 7), false);
    scripts = [(s) => { queueMicrotask(() => { assert.equal(a.stop("sock-3", 8), false); s.finish([{ type: "text", text: "ok" }], "end_turn"); }); }];
    const events: string[] = [];
    await a.send("sock-3", 7, "hi", (e) => events.push(e));
    assert.ok(!events.includes("assistant-stopped"));
    assert.equal((a as any).sessions.get("sock-3").history.length, 2);
  });

  test("a set_env_variable chip never shows the value", async () => {
    const a = fresh();
    const seen: any[] = [];
    scripts = [
      (s) => s.finish([{ type: "tool_use", id: "e1", name: "set_env_variable", input: { path: "G/app/.env", key: "API_TOKEN", value: "s3cret-value" } }], "tool_use"),
      (s) => s.finish([{ type: "text", text: "done" }], "end_turn"),
    ];
    await a.send("sock-4", 7, "set it", (e, d) => { if (e === "assistant-tool") seen.push(d); });
    assert.ok(seen.length >= 1);
    assert.ok(!JSON.stringify(seen).includes("s3cret-value"));
    assert.equal(seen[0].summary, "API_TOKEN · G/app/.env");
  });
});
