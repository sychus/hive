import { execFileSync } from "node:child_process";
import { resolve } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { TerminalManager, shellEnv, type PtyLike } from "../src/terminal/manager.ts";
import { TMUX_SESSION, attachArgs, supportedVersion, tmuxVersion } from "../src/terminal/tmux.ts";

const CONF = resolve(import.meta.dirname, "../../../scripts/tmux/hive.conf");

describe("tmux backend", () => {
  it("attaches on Hive's own socket with Hive's config, never the user's tmux", () => {
    expect(attachArgs({ socket: "hive", conf: "/x/hive.conf" }, "/home/me")).toEqual([
      "-L", "hive", "-f", "/x/hive.conf", "new-session", "-A", "-s", TMUX_SESSION, "-c", "/home/me",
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

  // Runs a real tmux with Hive's config, on a throwaway socket: a typo in hive.conf fails here.
  it.skipIf(!supportedVersion(tmuxVersion()))("hive.conf loads cleanly and sets the invisible, persistent options", () => {
    const socket = `hive-test-${process.pid}`;
    const tmux = (...args: string[]) => execFileSync("tmux", ["-L", socket, ...args], { encoding: "utf8" });
    try {
      tmux("-f", CONF, "new-session", "-d", "-s", TMUX_SESSION, "sleep 30");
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
