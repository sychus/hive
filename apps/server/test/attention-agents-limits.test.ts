import { describe, expect, it } from "vitest";
import { agentState } from "../src/agents/parse.ts";
import { activityFor, deriveAttention, type RawHookEvent } from "../src/events/attention.ts";
import { mergeLimits, parseStatuslineRecord } from "../src/limits/limits.ts";
import { isAllowedHost } from "../src/http/app.ts";

const ev = (event: string, extra: Partial<RawHookEvent> = {}): RawHookEvent => ({
  at: "2026-12-03T10:00:00.000Z",
  event,
  sessionId: "s1",
  notificationType: null,
  message: null,
  toolName: null,
  ...extra,
});

describe("attention", () => {
  it("flags a permission request", () => {
    const a = deriveAttention([ev("UserPromptSubmit"), ev("Notification", { notificationType: "permission_prompt", message: "Claude needs your permission to use Bash" })]);
    expect(a?.kind).toBe("permission");
  });

  it("the generic idle notice is NOT something waiting on the human", () => {
    const a = deriveAttention([ev("UserPromptSubmit"), ev("Notification", { notificationType: "idle_prompt", message: "Claude is waiting for your input" })]);
    expect(a?.kind).not.toBe("input");
    expect(a?.kind).not.toBe("permission");
  });

  it("flags AskUserQuestion via PreToolUse and an immediate PermissionRequest", () => {
    expect(deriveAttention([ev("PreToolUse", { toolName: "AskUserQuestion" })])?.kind).toBe("input");
    expect(deriveAttention([ev("PermissionRequest", { toolName: "Bash" })])?.message).toContain("Bash");
  });

  it("a question or plan is input, not a permission, including the generic notice that follows", () => {
    // The live sequence for AskUserQuestion (2.1.336): PreToolUse, PermissionRequest, then ~6 s later a generic notice.
    const ask = [
      ev("UserPromptSubmit"),
      ev("PreToolUse", { toolName: "AskUserQuestion" }),
      ev("PermissionRequest", { toolName: "AskUserQuestion" }),
      ev("Notification", { notificationType: "permission_prompt", message: "Claude needs your permission" }),
    ];
    expect(deriveAttention(ask)).toMatchObject({ kind: "input", message: "Asked you a question" });
    const plan = [ev("PermissionRequest", { toolName: "ExitPlanMode" }), ev("Notification", { notificationType: "permission_prompt" })];
    expect(deriveAttention(plan)).toMatchObject({ kind: "input", message: "Waiting for you to approve the plan" });
    // A real permission keeps its kind, and a notice after the human acted doesn't inherit an old question.
    expect(deriveAttention([ev("PermissionRequest", { toolName: "Bash" }), ev("Notification", { notificationType: "permission_prompt" })])?.kind).toBe("permission");
    expect(deriveAttention([ev("PermissionRequest", { toolName: "AskUserQuestion" }), ev("PostToolUse"), ev("Notification", { notificationType: "permission_prompt" })])?.kind).toBe("permission");
  });

  it("clears once the human acts", () => {
    expect(deriveAttention([ev("Notification", { notificationType: "permission_prompt" }), ev("UserPromptSubmit")])).toBeNull();
  });

  it("marks a finished turn until the next prompt", () => {
    expect(deriveAttention([ev("UserPromptSubmit"), ev("Stop")])?.kind).toBe("finished");
  });

  it("maps to activity: offline wins, then waiting, then busy", () => {
    expect(activityFor(false, "busy", null)).toBe("offline");
    expect(activityFor(true, "busy", { kind: "permission", message: "", at: "" })).toBe("waiting_permission");
    expect(activityFor(true, "busy", null)).toBe("working");
    expect(activityFor(true, "idle", null)).toBe("idle");
  });
});

describe("agent state", () => {
  const meta = { agentType: "Explore", description: "x", finished: false };
  const now = 1_000_000;

  it("an old meta without `finished` is stale, not running", () => {
    expect(agentState(meta, true, now - 10 * 60_000, now, 120_000)).toBe("stale");
  });

  it("is running only when the parent is online and the transcript is fresh", () => {
    expect(agentState(meta, true, now - 5_000, now, 120_000)).toBe("running");
    expect(agentState(meta, false, now - 5_000, now, 120_000)).toBe("stale");
  });

  it("finished wins", () => {
    expect(agentState({ ...meta, finished: true }, true, now, now, 120_000)).toBe("done");
  });
});

describe("plan limits", () => {
  const nowSec = 1_000;
  const rec = (at: number, rl: unknown) => parseStatuslineRecord({ at, session_id: `s${at}`, rate_limits: rl }, nowSec)!;

  it("never lets a newer record without limits erase good data", () => {
    const merged = mergeLimits([
      rec(10, { five_hour: { used_percentage: 62, resets_at: 5_000 } }),
      rec(20, null),
    ]);
    expect(merged.fiveHour?.usedPercentage).toBe(62);
  });

  it("drops windows whose reset time already passed", () => {
    expect(rec(10, { five_hour: { used_percentage: 99, resets_at: 500 } }).fiveHour).toBeNull();
  });
});

describe("host allowlist", () => {
  it("accepts only this machine by name and port", () => {
    expect(isAllowedHost("127.0.0.1:4777", 4777)).toBe(true);
    expect(isAllowedHost("localhost:4777", 4777)).toBe(true);
    expect(isAllowedHost("evil.example.com:4777", 4777)).toBe(false);
    expect(isAllowedHost(undefined, 4777)).toBe(false);
  });
});
