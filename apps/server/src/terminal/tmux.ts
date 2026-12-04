import { execFile, execFileSync } from "node:child_process";
import { basename } from "node:path";
import type { TerminalTab } from "@hive/contracts";

/**
 * Each terminal tab is its own tmux session on Hive's socket. Sessions, not windows: clients
 * attached to one session share its current window, so a tab switch in one browser would move
 * every other view (and a `tmux -L hive attach` in iTerm) too. One session per tab keeps each
 * view independent. The first tab is "main", the session phase 1 already used.
 */
export const DEFAULT_TAB = "main";
// Starts with a letter or digit: an id can never be mistaken for a tmux flag.
const TAB_ID = /^[a-z0-9][a-z0-9-]{0,31}$/;

export function isTabId(id: unknown): id is string {
  return typeof id === "string" && TAB_ID.test(id);
}

export interface TmuxTarget {
  socket: string;
  conf: string;
}

/** `=name` makes tmux match the session name exactly, never by prefix ("t-1" vs "t-10"). */
const exact = (tab: string) => `=${tab}`;

/**
 * argv for a tmux client that attaches to a tab, creating it on first use.
 * `-L` keeps Hive on its own socket; `-f` loads Hive's config, never ~/.tmux.conf.
 */
export function attachArgs(t: TmuxTarget, cwd: string, tab: string = DEFAULT_TAB): string[] {
  return ["-L", t.socket, "-f", t.conf, "new-session", "-A", "-s", tab, "-c", cwd];
}

/** Ends a tab and everything running in it ("Restart shell", or closing the tab). */
export function killSession(t: TmuxTarget, tab: string = DEFAULT_TAB): void {
  try {
    execFileSync("tmux", ["-L", t.socket, "kill-session", "-t", exact(tab)], { stdio: "ignore", timeout: 5000 });
  } catch {
    // No such session: nothing to end.
  }
}

/** A new tab id: short, sortable by creation, unique enough for one person's tabs. */
export function newTabId(nowMs: number = Date.now()): string {
  return `t-${nowMs.toString(36)}`;
}

/** Creates a tab (a detached session) in `cwd` and returns its id. */
export function createTab(t: TmuxTarget, cwd: string, id: string = newTabId()): string {
  execFileSync("tmux", ["-L", t.socket, "-f", t.conf, "new-session", "-d", "-s", id, "-c", cwd], { stdio: "ignore", timeout: 5000 });
  return id;
}

const SHELLS = new Set(["zsh", "bash", "fish", "sh", "dash", "ksh", "tcsh", "nu"]);

/** True when the tab runs nothing but its shell, so closing it loses no work. */
export function isIdleShell(command: string): boolean {
  return SHELLS.has(command.replace(/^-/, ""));
}

/** The title a person recognizes: what runs in it, and where. */
export function tabTitle(command: string, cwd: string, home: string): string {
  const where = cwd === home ? "~" : basename(cwd) || cwd;
  return isIdleShell(command) ? where : `${command} · ${where}`;
}

export const LIST_FORMAT = "#{session_name}\t#{session_created}\t#{pane_current_command}\t#{pane_current_path}";

/**
 * Parses `tmux list-panes -a -F LIST_FORMAT`: one line per pane, the first pane of each
 * session wins. Sessions that aren't valid tab ids (made by hand on this socket) are skipped.
 */
export function parseTabs(output: string, home: string): TerminalTab[] {
  const seen = new Map<string, TerminalTab & { created: number }>();
  for (const line of output.split("\n")) {
    const [id, created, command = "", cwd = ""] = line.split("\t");
    if (!id || !isTabId(id) || seen.has(id)) continue;
    seen.set(id, { id, title: tabTitle(command, cwd, home), busy: !isIdleShell(command), created: Number(created) || 0 });
  }
  return [...seen.values()]
    .sort((a, b) => (a.id === DEFAULT_TAB ? -1 : b.id === DEFAULT_TAB ? 1 : a.created - b.created))
    .map(({ created: _created, ...tab }) => tab);
}

/** Every tab, oldest first ("main" always first). Empty when Hive's tmux isn't running yet. */
export function listTabs(t: TmuxTarget, home: string): Promise<TerminalTab[]> {
  return new Promise((resolve) => {
    execFile("tmux", ["-L", t.socket, "list-panes", "-a", "-F", LIST_FORMAT], { timeout: 5000 }, (error, stdout) => {
      resolve(error ? [] : parseTabs(stdout, home));
    });
  });
}

/** True when a tmux binary answers `-V`. */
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
