import { describe, expect, it } from "vitest";
import { applyLine, createTranscriptState, summarize } from "../src/transcripts/parse.ts";
import { costOf } from "../src/pricing/pricing.ts";

const usage = (output: number) => ({
  input_tokens: 10,
  output_tokens: output,
  output_tokens_details: { thinking_tokens: 50 },
  cache_read_input_tokens: 1000,
  cache_creation_input_tokens: 200,
  cache_creation: { ephemeral_5m_input_tokens: 0, ephemeral_1h_input_tokens: 200 },
});

const assistant = (id: string, content: unknown[], output = 100) => ({
  type: "assistant",
  timestamp: "2026-12-03T10:00:00.000Z",
  message: { id, model: "claude-opus-5-5", usage: usage(output), content },
});

function run(lines: object[]) {
  const state = createTranscriptState();
  for (const l of lines) applyLine(state, l as Record<string, unknown>);
  return summarize(state, 40);
}

describe("usage", () => {
  it("dedupes repeated lines of the same message, keeping the last counts", () => {
    const s = run([
      assistant("msg_1", [{ type: "thinking" }], 100),
      assistant("msg_1", [{ type: "text", text: "hola" }], 100),
      assistant("msg_1", [{ type: "tool_use", name: "Bash" }], 120),
    ]);
    expect(s.usage.output).toBe(120);
    expect(s.usage.cacheRead).toBe(1000);
  });

  it("does not add thinking tokens on top of output tokens", () => {
    expect(run([assistant("m", [], 363)]).usage.output).toBe(363);
  });

  it("prices 1h cache writes at 2x input", () => {
    const cost = costOf("claude-opus-5-5", { input: 0, output: 0, cacheRead: 0, cacheWrite5m: 0, cacheWrite1h: 1_000_000 });
    expect(cost).toBe(8);
  });

  it("an unpriced model marks the cost partial but keeps the known part", () => {
    const unknown = { ...assistant("x", []), message: { ...assistant("x", []).message, model: "claude-unknown-9" } };
    const s = run([assistant("m", []), unknown]);
    expect(s.cost.partial).toBe(true);
    expect(s.cost.usd).toBeGreaterThan(0);
  });

  it("ignores <synthetic> lines: Claude Code writes them without calling the API", () => {
    const synthetic = { ...assistant("s", []), message: { ...assistant("s", []).message, model: "<synthetic>" } };
    const s = run([synthetic]);
    expect(s.cost).toEqual({ usd: 0, partial: false });
    expect(s.usage.output).toBe(0);
  });
});

describe("advisor calls", () => {
  it("adds advisor iterations, which are not in the top-level usage, once per message", () => {
    const withAdvisor = (output: number) => ({
      ...assistant("m", [], output),
      message: {
        ...assistant("m", [], output).message,
        usage: { ...usage(output), iterations: [{ type: "message" }, { type: "advisor_message", model: "claude-opus-5-5", input_tokens: 1_000_000, output_tokens: 0 }] },
      },
    });
    const s = run([withAdvisor(100), withAdvisor(100)]);
    expect(s.usage.input).toBe(10 + 1_000_000);
    expect(s.cost.usd).toBeGreaterThan(4);
  });
});

describe("permission mode", () => {
  it("keeps the LAST permission-mode line", () => {
    const s = run([
      { type: "permission-mode", permissionMode: "default" },
      { type: "permission-mode", permissionMode: "plan" },
      { type: "permission-mode", permissionMode: "auto" },
    ]);
    expect(s.permissionMode).toBe("auto");
  });
});

describe("thread", () => {
  it("shows user and assistant text, summarizes tools and never exposes tool results", () => {
    const s = run([
      { type: "user", uuid: "u1", message: { content: "revisá el PR" } },
      assistant("a1", [{ type: "tool_use", name: "Read" }, { type: "tool_use", name: "Read" }]),
      { type: "user", uuid: "u2", message: { content: [{ type: "tool_result", content: "SECRET FILE CONTENT" }] } },
      assistant("a2", [{ type: "text", text: "Listo, todo pasa." }]),
    ]);
    expect(s.thread.map((m) => m.role)).toEqual(["user", "activity", "assistant"]);
    expect(s.thread[1]?.tools).toEqual([{ name: "Read", count: 2 }]);
    expect(JSON.stringify(s.thread)).not.toContain("SECRET");
  });

  it("skips meta lines and harness-injected blocks", () => {
    const s = run([
      { type: "user", uuid: "u1", isMeta: true, message: { content: "meta" } },
      { type: "user", uuid: "u2", message: { content: "<system-reminder>x</system-reminder>" } },
    ]);
    expect(s.thread).toHaveLength(0);
  });

  it("shortens MCP tool names", () => {
    const s = run([assistant("a", [{ type: "tool_use", name: "mcp__claude_ai_Slack__slack_read_channel" }])]);
    expect(s.thread.at(-1)?.tools).toEqual([{ name: "slack_read_channel", count: 1 }]);
    expect(s.thread.at(-1)?.live).toBe(true);
  });
});
