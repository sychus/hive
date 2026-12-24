import { mkdtemp, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { allowedOrigins } from "../src/actions/guard.ts";
import { parseProcessFacts, preflightSend } from "../src/actions/preflight.ts";
import { sanitizeMessage } from "../src/actions/sanitize.ts";
import { AckStore } from "../src/actions/store.ts";
import { dialogState, type RawHookEvent } from "../src/events/attention.ts";
import { createApp, type Actions } from "../src/http/app.ts";
import type { LiveSession } from "../src/sessions/registry.ts";

const ID = "00000000-0000-0000-0000-000000000001";
const ORIGINS = allowedOrigins(5173, 4777);

function appWith(actions: Actions) {
  const service = { current: () => null, build: async () => ({}) as never, subscribe: () => () => {} };
  return createApp(service as never, 4777, actions, ORIGINS, null);
}

const post = (path: string, headers: Record<string, string>, body = JSON.stringify({ text: "hola" })) =>
  new Request(`http://127.0.0.1:4777${path}`, { method: "POST", headers: { host: "127.0.0.1:4777", ...headers }, body });

describe("CSRF guard on write routes", () => {
  const ok = {
    sendMessage: vi.fn(async () => ({ ok: true as const })),
    markReviewed: vi.fn(async () => ({ ok: true as const })),
    waitForApproval: vi.fn(async () => null),
    decideApproval: vi.fn(async () => ({ ok: true as const })),
    deleteSession: vi.fn(async () => ({ ok: true as const })),
    setNotify: vi.fn(async () => ({ ok: true as const })),
    setTicket: vi.fn(async () => ({ ok: true as const })),
  };
  const app = appWith(ok);

  it("rejects a request without Origin", async () => {
    const res = await app.request(post(`/api/sessions/${ID}/message`, { "content-type": "application/json" }));
    expect(res.status).toBe(403);
  });

  it("rejects a foreign Origin even with the right Host", async () => {
    const res = await app.request(post(`/api/sessions/${ID}/message`, { origin: "https://evil.example.com", "content-type": "application/json" }));
    expect(res.status).toBe(403);
  });

  it("rejects text/plain (a 'simple' cross-site POST)", async () => {
    const res = await app.request(post(`/api/sessions/${ID}/message`, { origin: "http://127.0.0.1:5173", "content-type": "text/plain" }));
    expect(res.status).toBe(415);
  });

  it("never reaches the action when the guard fails", () => {
    expect(ok.sendMessage).not.toHaveBeenCalled();
  });

  it("lets our own UI through", async () => {
    const res = await app.request(post(`/api/sessions/${ID}/message`, { origin: "http://localhost:5173", "content-type": "application/json" }));
    expect(res.status).toBe(200);
    expect(ok.sendMessage).toHaveBeenCalledWith(ID, "hola", undefined);
  });

  it("rejects malformed session ids", async () => {
    const res = await app.request(post(`/api/sessions/..%2F..%2Fetc/message`, { origin: "http://localhost:5173", "content-type": "application/json" }));
    expect(res.status).toBeGreaterThanOrEqual(400);
  });
});

describe("sanitizeMessage", () => {
  it("strips control characters that drive the TUI", () => {
    const r = sanitizeMessage("hola\u001b[2J\u0003\u0015 mundo");
    expect(r).toEqual({ ok: true, text: "hola[2J mundo" });
  });

  it("collapses newlines so nothing submits early", () => {
    expect(sanitizeMessage("línea 1\nlínea 2\r\nlínea 3")).toEqual({ ok: true, text: "línea 1 línea 2 línea 3" });
  });

  it("refuses a leading '!': Claude Code would run it as a shell command", () => {
    expect(sanitizeMessage("!rm -rf ~")).toEqual({ ok: false, code: "shell_command" });
    expect(sanitizeMessage("   !ls").ok).toBe(false);
    expect(sanitizeMessage("hola ! chau").ok).toBe(true);
  });

  it("refuses a leading '/': /clear would wipe the session", () => {
    expect(sanitizeMessage("/clear")).toEqual({ ok: false, code: "slash_command" });
    expect(sanitizeMessage("use a/b paths").ok).toBe(true);
  });

  it("rejects empty, non-string and oversized input", () => {
    expect(sanitizeMessage("  \n ").ok).toBe(false);
    expect(sanitizeMessage(42).ok).toBe(false);
    expect(sanitizeMessage("x".repeat(5000)).ok).toBe(false);
  });
});

describe("preflightSend", () => {
  const session = { sessionId: ID, pid: 1, online: true } as LiveSession;
  const fg = { tty: "ttys003", foreground: true };
  const ev = (event: string, extra: Partial<RawHookEvent> = {}): RawHookEvent => ({
    at: "2026-12-03T10:00:00.000Z", event, sessionId: ID, notificationType: null, message: null, toolName: null, agentId: null, agentType: null, ...extra,
  });

  const quiet = [ev("SessionStart")];
  const check = (events: RawHookEvent[], transcriptAt: string | null = null, s = session, p = fg) =>
    preflightSend(s, p, dialogState(events, () => transcriptAt));

  it("allows a live, foreground session with hooks loaded and nothing pending; normalizes the tty", () => {
    expect(check(quiet)).toEqual({ ok: true, tty: "/dev/ttys003" });
  });

  it("refuses when Claude exited: the text would run in the shell", () => {
    expect(check(quiet, null, { ...session, online: false }).ok).toBe(false);
  });

  it("refuses when claude is not the foreground process of its tty", () => {
    expect(check(quiet, null, session, { tty: "ttys003", foreground: false }).ok).toBe(false);
  });

  it("refuses a session that never proved it loaded the hooks: a dialog could be open unseen", () => {
    const r = check([]);
    expect(r.ok).toBe(false);
    expect(r.ok ? null : r.code).toBe("hooks_not_loaded");
  });

  it("refuses while a permission prompt or a question is open", () => {
    expect(check([ev("PermissionRequest", { toolName: "Bash" })]).ok).toBe(false);
    expect(check([ev("PreToolUse", { toolName: "AskUserQuestion" })]).ok).toBe(false);
    expect(check([ev("PreToolUse", { toolName: "ExitPlanMode" })]).ok).toBe(false);
    expect(check([ev("Notification", { notificationType: "permission_prompt" })]).ok).toBe(false);
  });

  it("allows again once the human answered, or once the transcript moved on after the prompt", () => {
    expect(check([ev("PermissionRequest"), ev("UserPromptSubmit")]).ok).toBe(true);
    expect(check([ev("PermissionRequest")], "2026-12-03T10:00:05.000Z").ok).toBe(true);
    expect(check([ev("PermissionRequest")], "2026-12-03T09:59:59.000Z").ok).toBe(false);
  });

  it("a finished turn does not block sending", () => {
    expect(check([ev("UserPromptSubmit"), ev("Stop")]).ok).toBe(true);
  });

  it("parses ps output, including the foreground marker", () => {
    expect(parseProcessFacts("ttys003  S+\n")).toEqual({ tty: "ttys003", foreground: true });
    expect(parseProcessFacts("ttys003  S\n")).toEqual({ tty: "ttys003", foreground: false });
    expect(parseProcessFacts("??  Ss")).toEqual({ tty: null, foreground: false });
    expect(parseProcessFacts("")).toBeNull();
  });
});

describe("AckStore", () => {
  it("persists acks atomically and reloads them", async () => {
    const file = join(await mkdtemp(join(tmpdir(), "hive-ack-")), "acks.json");
    await new AckStore(file).ack(ID, "2026-12-03T10:00:00.000Z");
    expect(JSON.parse(await readFile(file, "utf8"))).toEqual({ [ID]: "2026-12-03T10:00:00.000Z" });
    expect(await new AckStore(file).get(ID)).toBe("2026-12-03T10:00:00.000Z");
  });
});
