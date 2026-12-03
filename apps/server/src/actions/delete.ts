import { REASON, type ReasonCode } from "@hive/contracts";
import type { LiveSession } from "../sessions/registry.ts";

/**
 * What a "delete session" click is allowed to do, decided from facts read AT CLICK TIME.
 * Delete never removes the transcript: it stops the process and hides the row.
 */
export type DeletePlan = { kind: "refuse"; code: ReasonCode } | { kind: "hide" } | { kind: "kill"; pid: number };

export function planDelete(session: LiveSession | undefined, confirmName: unknown, processName: string | null): DeletePlan {
  if (!session) return { kind: "refuse", code: REASON.SESSION_NOT_FOUND };
  // Typed confirmation, checked on the server too: the UI's check alone is not a guard.
  if (typeof confirmName !== "string" || confirmName !== session.name) return { kind: "refuse", code: REASON.NAME_MISMATCH };
  // Already gone (pid dead, or reused by another process): nothing to kill, just hide it.
  if (!session.online) return { kind: "hide" };
  // Alive with the right start time, but only ever signal a claude process.
  if (processName !== "claude") return { kind: "refuse", code: REASON.NOT_CLAUDE };
  return { kind: "kill", pid: session.pid };
}

const SHELLS = new Set(["zsh", "-zsh", "bash", "-bash", "fish", "-fish", "sh", "-sh", "login", "tmux"]);

/**
 * After claude exits, close its tab only if what remains in the foreground is just a shell.
 * Anything else running there (a build, an editor, another tool) keeps the tab open.
 * Input: `ps -t <tty> -o stat= -o comm=` lines.
 */
export function onlyShellsInForeground(psOutput: string | null): boolean | null {
  const lines = (psOutput ?? "").split("\n").map((l) => l.trim()).filter(Boolean);
  if (lines.length === 0) return null; // the tab is gone already
  const foreground = lines
    .map((l) => l.split(/\s+/))
    .filter(([stat]) => stat?.includes("+"))
    .map(([, ...comm]) => comm.join(" ").split("/").at(-1) ?? "");
  return foreground.every((c) => SHELLS.has(c));
}
