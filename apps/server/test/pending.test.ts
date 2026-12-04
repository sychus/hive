import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { preflightSend } from "../src/actions/preflight.ts";
import { DIALOG, deriveAttention, dialogState, parseHookEvent, pendingPrompts, type RawHookEvent } from "../src/events/attention.ts";
import type { LiveSession } from "../src/sessions/registry.ts";

/**
 * Recorded live (Claude Code 2.1.336): the main agent launches two background subagents in
 * parallel; each asks permission for a Bash command; A is approved first, then B. The spike
 * logged every hook. Production Hive only installs the events below, so the replay keeps only
 * those: tests must not pass on signals Hive never receives (PostToolUse, SubagentStart...).
 */
const INSTALLED = new Set(["SessionStart", "UserPromptSubmit", "Notification", "PermissionRequest", "Stop", "SubagentStop"]);
const installed = (e: RawHookEvent) =>
  INSTALLED.has(e.event) || (e.event === "PreToolUse" && (e.toolName === "AskUserQuestion" || e.toolName === "ExitPlanMode"));

const recorded = readFileSync(resolve(import.meta.dirname, "fixtures/parallel-subagents.events.jsonl"), "utf8")
  .split("\n")
  .filter(Boolean)
  .map((l) => parseHookEvent(JSON.parse(l))!)
  .filter(installed);

const A = "a3ede806254d8fc16";
const B = "a549e20e2304f4011";
/** The events Hive had seen up to the first event of `kind` for `agentId` (inclusive). */
function until(event: string, agentId: string | null, nth = 1): RawHookEvent[] {
  let seen = 0;
  const i = recorded.findIndex((e) => e.event === event && e.agentId === agentId && ++seen === nth);
  if (i < 0) throw new Error(`no ${event} for ${agentId}`);
  return recorded.slice(0, i + 1);
}

describe("parallel subagents, replayed from the recorded hook sequence", () => {
  it("the main agent's Stop comes BEFORE the subagents ask: it must not read as 'finished' once they do", () => {
    const stopAt = recorded.findIndex((e) => e.event === "Stop");
    const firstAsk = recorded.findIndex((e) => e.event === "PermissionRequest");
    expect(stopAt).toBeLessThan(firstAsk);
    expect(deriveAttention(until("PermissionRequest", A))?.kind).toBe("permission");
  });

  it("both prompts are open at once, one per agent, and the top one says who asks and how many wait", () => {
    const events = until("PermissionRequest", B);
    expect(pendingPrompts(events).map((p) => p.agentId).sort()).toEqual([A, B].sort());
    expect(deriveAttention(events)?.message).toBe("general-purpose agent · Wants to use Bash (+1 more waiting)");
  });

  it("A finishing injects a UserPromptSubmit that must NOT clear B's prompt (the old rule did)", () => {
    const events = until("UserPromptSubmit", null, 2); // the injected one, right after A's SubagentStop
    expect(events.some((e) => e.event === "SubagentStop" && e.agentId === A)).toBe(true);
    expect(pendingPrompts(events).map((p) => p.agentId)).toEqual([B]);
  });

  it("in that window a message is refused: it could answer B's dialog", () => {
    const dialog = dialogState(until("UserPromptSubmit", null, 2));
    expect(dialog.state).toBe(DIALOG.OPEN);
    const session = { sessionId: "00000000-0000-4000-8000-0000000000c1", pid: 1, online: true } as LiveSession;
    expect(preflightSend(session, { tty: "ttys009", foreground: true }, dialog)).toMatchObject({ ok: false, code: "permission_open" });
  });

  it("B's SubagentStop closes the last prompt", () => {
    expect(pendingPrompts(until("SubagentStop", B))).toEqual([]);
  });

  it("an agent's own transcript moving on resolves its prompt before its SubagentStop arrives", () => {
    const events = until("PermissionRequest", B);
    const aAnswered = (id: string | null) => (id === A ? "2026-12-04T02:13:21.500Z" : null);
    expect(pendingPrompts(events, aAnswered).map((p) => p.agentId)).toEqual([B]);
  });

  it("ignores the stray SubagentStop of an internal agent that never asked anything", () => {
    const stray = recorded.find((e) => e.event === "SubagentStop" && e.agentType === null);
    expect(stray).toBeDefined();
    expect(pendingPrompts(until("PermissionRequest", B)).length).toBe(2);
  });

  it("the generic permission notice that follows the requests adds no phantom prompt", () => {
    const withNotices = recorded.slice(0, recorded.findIndex((e) => e.event === "SubagentStop" && e.agentId === A));
    expect(withNotices.filter((e) => e.event === "Notification").length).toBeGreaterThan(0);
    expect(pendingPrompts(withNotices).map((p) => p.agentId).sort()).toEqual([A, B].sort());
  });
});
