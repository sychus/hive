import { execFileSync } from "node:child_process";
import { resolve } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { TerminalManager, shellEnv, type PtyLike } from "../src/terminal/manager.ts";
import { DEFAULT_TAB, LIST_FORMAT, attachArgs, createTab, isTabId, killSession, listTabs, newTabId, parseTabs, supportedVersion, tabTitle, tmuxVersion } from "../src/terminal/tmux.ts";

const CONF = resolve(import.meta.dirname, "../../../scripts/tmux/hive.conf");

describe("tmux backend", () => {
  it("attaches on Hive's own socket with Hive's config, never the user's tmux", () => {
    expect(attachArgs({ socket: "hive", conf: "/x/hive.conf" }, "/home/me")).toEqual([
      "-L", "hive", "-f", "/x/hive.conf", "new-session", "-A", "-s", DEFAULT_TAB, "-c", "/home/me",
    ]);
    expect(attachArgs({ socket: "hive", conf: "/c" }, "/h", "t-abc")).toContain("t-abc");
  });

  it("tab ids: only short lowercase ids reach tmux (no targets, flags or paths)", () => {
    expect(isTabId("main")).toBe(true);
    expect(isTabId(newTabId(1_765_000_000_000))).toBe(true);
    for (const bad of ["", "Main", "-t", "a:b", "../x", "a.b", "x".repeat(33), 3, null]) expect(isTabId(bad)).toBe(false);
  });

  it("titles say what runs and where; an idle shell shows only the folder", () => {
    expect(tabTitle("zsh", "/Users/me", "/Users/me")).toBe("~");
    expect(tabTitle("-zsh", "/Users/me/code/hive", "/Users/me")).toBe("hive");
    expect(tabTitle("claude", "/Users/me/code/hive", "/Users/me")).toBe("claude · hive");
  });

  it("parses list-panes: one tab per session, main first then oldest, foreign sessions skipped", () => {
    const out = [
      "t-b\t300\tclaude\t/Users/me/code/api",
      "main\t200\tzsh\t/Users/me",
      "t-a\t100\tzsh\t/Users/me/code/web",
      "t-a\t100\tvim\t/Users/me/code/web",
      "My Session\t50\tzsh\t/tmp",
    ].join("\n");
    expect(parseTabs(out, "/Users/me")).toEqual([
      { id: "main", title: "~", busy: false },
      { id: "t-a", title: "web", busy: false },
      { id: "t-b", title: "claude · api", busy: true },
    ]);
  });

  it.each([
    ["tmux 3.6a", true],
    ["tmux 3.2", true],
    ["tmux next-3.4", true],
    ["tmux 3.1c", false],
    ["tmux 2.9", false],
    [null, false],
    ["garbage", false],
  ])("version %s supported: %s", (v, ok) => {
    expect(supportedVersion(v)).toBe(ok);
  });

  it("a shell started by a Hive server running inside tmux is not told it is nested", () => {
    const env = shellEnv({ PATH: "/usr/bin", TMUX: "/tmp/tmux-501/default,1,0", TMUX_PANE: "%3", HOME: "/h" });
    expect(env.TMUX).toBeUndefined();
    expect(env.TMUX_PANE).toBeUndefined();
    expect(env.HOME).toBe("/h");
  });

  it("passes 'fresh' (Restart shell) through to the spawner", () => {
    const pty = { pid: 1, onData: () => ({ dispose() {} }), onExit: () => ({ dispose() {} }), write: vi.fn(), resize: vi.fn(), kill: vi.fn() } satisfies PtyLike;
    const spawn = vi.fn(() => pty);
    new TerminalManager(spawn).open(100, 30, { fresh: true });
    expect(spawn).toHaveBeenCalledWith(100, 30, { fresh: true });
  });

  it.skipIf(!supportedVersion(tmuxVersion()))("creates, lists and closes real tabs on a throwaway socket", async () => {
    const t = { socket: `hive-tabs-${process.pid}`, conf: CONF };
    try {
      createTab(t, "/tmp", "main");
      const id = createTab(t, "/tmp");
      expect((await listTabs(t, "/nowhere")).map((x) => x.id)).toEqual(["main", id]);
      killSession(t, id);
      expect((await listTabs(t, "/nowhere")).map((x) => x.id)).toEqual(["main"]);
      expect(LIST_FORMAT).toContain("session_name");
    } finally {
      try {
        execFileSync("tmux", ["-L", t.socket, "kill-server"], { stdio: "ignore" });
      } catch {
        // gone
      }
    }
  });

  // Runs a real tmux with Hive's config, on a throwaway socket: a typo in hive.conf fails here.
  it.skipIf(!supportedVersion(tmuxVersion()))("hive.conf loads cleanly and sets the invisible, persistent options", () => {
    const socket = `hive-test-${process.pid}`;
    const tmux = (...args: string[]) => execFileSync("tmux", ["-L", socket, ...args], { encoding: "utf8" });
    try {
      tmux("-f", CONF, "new-session", "-d", "-s", DEFAULT_TAB, "sleep 30");
      const opts = tmux("show-options", "-g");
      expect(opts).toMatch(/^prefix None$/m);
      expect(opts).toMatch(/^status off$/m);
      expect(opts).toMatch(/^mouse on$/m);
      expect(tmux("show-options", "-s")).toMatch(/^set-clipboard on$/m);
    } finally {
      try {
        tmux("kill-server");
      } catch {
        // already gone
      }
    }
  });
});
