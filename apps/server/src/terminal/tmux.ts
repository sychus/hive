import { execFileSync } from "node:child_process";

/** The session every Hive terminal tab attaches to (phase 1: one shared shell). */
export const TMUX_SESSION = "main";

export interface TmuxTarget {
  socket: string;
  conf: string;
}

/**
 * argv for a tmux client that attaches to Hive's session, creating it on first use.
 * `-L` keeps Hive on its own socket; `-f` loads Hive's config, never ~/.tmux.conf.
 */
export function attachArgs(t: TmuxTarget, cwd: string): string[] {
  return ["-L", t.socket, "-f", t.conf, "new-session", "-A", "-s", TMUX_SESSION, "-c", cwd];
}

/** Ends Hive's session and everything running in it ("Restart shell"). */
export function killSession(t: TmuxTarget): void {
  try {
    execFileSync("tmux", ["-L", t.socket, "kill-session", "-t", TMUX_SESSION], { stdio: "ignore", timeout: 5000 });
  } catch {
    // No such session: nothing to end.
  }
}

/** True when a tmux binary answers `-V` (any version Hive's config needs: 3.2+). */
export function tmuxVersion(): string | null {
  try {
    return execFileSync("tmux", ["-V"], { encoding: "utf8", timeout: 5000 }).trim();
  } catch {
    return null;
  }
}

/** "tmux 3.6a" → true for 3.2 and later (terminal-features, window-size latest). */
export function supportedVersion(v: string | null): boolean {
  const m = v ? /(\d+)\.(\d+)/.exec(v) : null;
  if (!m) return false;
  const [major, minor] = [Number(m[1]), Number(m[2])];
  return major > 3 || (major === 3 && minor >= 2);
}
