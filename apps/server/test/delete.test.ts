import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { allowedOrigins } from "../src/actions/guard.ts";
import { onlyShellsInForeground, parsePsProcess, planDelete } from "../src/actions/delete.ts";
import { HiddenStore } from "../src/actions/store.ts";
import { createApp, type Actions } from "../src/http/app.ts";
import type { LiveSession } from "../src/sessions/registry.ts";

const SID = "00000000-0000-4000-8000-000000000001";
const live = { sessionId: SID, pid: 4242, name: "reviewer", online: true } as LiveSession;

describe("planDelete", () => {
  it("kills only a live claude process whose name was typed exactly", () => {
    expect(planDelete(live, "reviewer", "claude")).toEqual({ kind: "kill", pid: 4242 });
  });

  it("refuses when the typed name doesn't match (checked on the server, not only in the UI)", () => {
    expect(planDelete(live, "Reviewer", "claude")).toEqual({ kind: "refuse", code: "name_mismatch" });
    expect(planDelete(live, undefined, "claude")).toEqual({ kind: "refuse", code: "name_mismatch" });
  });

  it("never signals a process that isn't claude (pid reused by something else)", () => {
    expect(planDelete(live, "reviewer", "zsh")).toEqual({ kind: "refuse", code: "not_claude" });
    expect(planDelete(live, "reviewer", null)).toEqual({ kind: "refuse", code: "not_claude" });
  });

  it("a session that is already gone (or whose pid was reused) is only hidden, never killed", () => {
    expect(planDelete({ ...live, online: false }, "reviewer", "claude")).toEqual({ kind: "hide" });
  });

  it("unknown session", () => {
    expect(planDelete(undefined, "reviewer", "claude")).toEqual({ kind: "refuse", code: "session_not_found" });
  });
});

describe("onlyShellsInForeground", () => {
  it("closes the tab when only a shell is left in the foreground", () => {
    expect(onlyShellsInForeground("Ss   -zsh\nS+   -zsh\n")).toBe(true);
    expect(onlyShellsInForeground("S+   /bin/zsh\n")).toBe(true);
  });

  it("keeps the tab when anything else runs in the foreground", () => {
    expect(onlyShellsInForeground("Ss   -zsh\nS+   node\n")).toBe(false);
    expect(onlyShellsInForeground("S+   vim\n")).toBe(false);
  });

  it("reports a tab that is already gone", () => {
    expect(onlyShellsInForeground("")).toBeNull();
  });
});

describe("HiddenStore", () => {
  it("hides by session id AND pid, so a resumed session (new pid) shows again", async () => {
    const file = join(await mkdtemp(join(tmpdir(), "hive-hidden-")), "hidden.json");
    await new HiddenStore(file).hide(SID, 4242);
    const reloaded = new HiddenStore(file);
    expect(await reloaded.isHidden(SID, 4242)).toBe(true);
    expect(await reloaded.isHidden(SID, 5555)).toBe(false);
  });
});

describe("delete route", () => {
  const deleteSession = vi.fn(async () => ({ ok: true as const, deleted: { action: "SIGTERM" as const, tab: "closed" as const } }));
  const actions = {
    sendMessage: vi.fn(),
    markReviewed: vi.fn(),
    waitForApproval: vi.fn(),
    decideApproval: vi.fn(),
    deleteSession,
    setNotify: vi.fn(),
  } as unknown as Actions;
  const service = { current: () => null, build: async () => ({}) as never, subscribe: () => () => {} };
  const app = createApp(service as never, 4777, actions, allowedOrigins(5173, 4777), null);
  const post = (headers: Record<string, string>) =>
    new Request(`http://127.0.0.1:4777/api/sessions/${SID}/delete`, {
      method: "POST",
      headers: { host: "127.0.0.1:4777", "content-type": "application/json", ...headers },
      body: JSON.stringify({ confirmName: "reviewer" }),
    });

  it("is CSRF-guarded like every other write", async () => {
    expect((await app.request(post({}))).status).toBe(403);
    expect((await app.request(post({ origin: "https://evil.example" }))).status).toBe(403);
    expect(deleteSession).not.toHaveBeenCalled();
  });

  it("passes the typed name through and reports what happened", async () => {
    const res = await app.request(post({ origin: "http://127.0.0.1:5173" }));
    expect(await res.json()).toEqual({ ok: true, deleted: { action: "SIGTERM", tab: "closed" } });
    expect(deleteSession).toHaveBeenCalledWith(SID, "reviewer");
  });
});

describe("parsePsProcess", () => {
  it("reads a plain command and its tty", () => {
    expect(parsePsProcess("/usr/local/bin/claude ttys003")).toEqual({ processName: "claude", tty: "ttys003" });
  });

  it("keeps a path with spaces whole: the Claude desktop app runs from 'Application Support'", () => {
    const line = "/Users/sychus/Library/Application Support/Claude/claude-code/2.1.347/abc/claude.app/Contents/MacOS/claude ??";
    expect(parsePsProcess(line)).toEqual({ processName: "claude", tty: "??" });
  });

  it("a name that merely ends like claude is still not claude", () => {
    expect(parsePsProcess("/Users/x/Application Support/tool ttys001").processName).toBe("tool");
  });

  it("returns nulls when the process is gone (ps prints nothing)", () => {
    expect(parsePsProcess("")).toEqual({ processName: null, tty: null });
    expect(parsePsProcess(null)).toEqual({ processName: null, tty: null });
  });
});
