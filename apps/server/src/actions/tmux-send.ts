import { execFile } from "node:child_process";
import { REASON } from "@hive/contracts";
import type { TerminalAdapter } from "./iterm.ts";

/** Runs tmux with argv (never a shell). Resolves stdout, or null when tmux failed or is absent. */
export type TmuxRun = (args: string[]) => Promise<string | null>;

const execTmux: TmuxRun = (args) =>
  new Promise((resolve) => {
    execFile("tmux", args, { timeout: 5000 }, (error, stdout) => resolve(error ? null : stdout));
  });

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** `#{pane_id}\t#{session_name}\t#{pane_tty}` per line → the pane attached to `tty`, if any. */
export function findPane(listing: string, tty: string): { pane: string; session: string } | null {
  for (const line of listing.split("\n")) {
    const [pane, session, paneTty] = line.split("\t");
    if (pane && session && paneTty === tty) return { pane, session };
  }
  return null;
}

/**
 * tmux reads a `;` that ends an argument as its command separator, even from argv, so a message
 * ending in `;` would lose it (and one ending in `\;` its backslash). Escaping it keeps the text.
 */
export function literalArg(text: string): string {
  return text.endsWith(";") ? `${text.slice(0, -1)}\\;` : text;
}

/**
 * A session started in Hive's own terminal runs in a pane on Hive's tmux socket, not in an
 * iTerm2 tab, so iTerm2 can never find its tty. This adapter types into that pane instead.
 * `find` tells the caller whether the tty is one of Hive's panes at all.
 */
export function tmuxAdapter(socket: string, run: TmuxRun = execTmux, pauseMs = 150) {
  const base = ["-L", socket];
  const find = async (tty: string) => {
    const listing = await run([...base, "list-panes", "-a", "-F", "#{pane_id}\t#{session_name}\t#{pane_tty}"]);
    return listing === null ? null : findPane(listing, tty);
  };
  return {
    find,
    /**
     * `-l` types the text as literal keys (no key-name lookup), `--` stops a leading `-` from
     * being read as a flag. Enter goes separately after a pause, as in the iTerm2 adapter: text
     * and CR in one burst can be read as a paste by the TUI, leaving the message unsent.
     */
    async send(pane: string, text: string): Promise<boolean> {
      if ((await run([...base, "send-keys", "-t", pane, "-l", "--", literalArg(text)])) === null) return false;
      await sleep(pauseMs);
      return (await run([...base, "send-keys", "-t", pane, "Enter"])) !== null;
    },
    /** Ends the tab (tmux session) the pane belongs to. `=` matches the name exactly. */
    async close(session: string): Promise<boolean> {
      return (await run([...base, "kill-session", "-t", `=${session}`])) !== null;
    },
  };
}

/**
 * Hive's own terminal first, the outer terminal app otherwise: a tty that belongs to a pane on
 * Hive's tmux socket is handled there, and every other tty goes to `fallback` (iTerm2) unchanged.
 */
export function routedAdapter(tmux: ReturnType<typeof tmuxAdapter>, fallback: TerminalAdapter): TerminalAdapter {
  return {
    async send(tty, text) {
      const hit = await tmux.find(tty);
      if (!hit) return fallback.send(tty, text);
      return (await tmux.send(hit.pane, text)) ? { ok: true } : { ok: false, code: REASON.NO_TERMINAL };
    },
    async close(tty) {
      const hit = await tmux.find(tty);
      if (!hit) return fallback.close(tty);
      return (await tmux.close(hit.session)) ? "closed" : "error";
    },
  };
}
