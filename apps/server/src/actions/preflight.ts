import { ATTENTION_KIND, REASON, type ReasonCode } from "@hive/contracts";
import { DIALOG, type DialogState } from "../events/attention.ts";
import type { LiveSession } from "../sessions/registry.ts";

/** Fresh process facts for the session's pid, read at send time (never from the cached snapshot). */
export interface ProcessFacts {
  tty: string | null;
  /** True when claude is the foreground process group of its terminal. */
  foreground: boolean;
}

export type Preflight = { ok: true; tty: string } | { ok: false; code: ReasonCode };

/**
 * Typing into the wrong thing is the failure that matters:
 * - Claude exited → the tab is a shell and the message would RUN as a command.
 * - A permission or question dialog is open → "1"/"y" in the message would answer it.
 */
export function preflightSend(session: LiveSession | undefined, proc: ProcessFacts | null, dialog: DialogState): Preflight {
  if (!session) return { ok: false, code: REASON.SESSION_NOT_FOUND };
  if (!session.online) return { ok: false, code: REASON.SESSION_CLOSED };
  if (!proc?.tty) return { ok: false, code: REASON.NO_TERMINAL };
  if (!proc.foreground) return { ok: false, code: REASON.NOT_FOREGROUND };
  const blocked = dialogBlock(dialog);
  if (blocked) return { ok: false, code: blocked };
  return { ok: true, tty: proc.tty.startsWith("/dev/") ? proc.tty : `/dev/${proc.tty}` };
}

/** The dialog part of the rule, shared with the snapshot so UI and server never disagree. */
export function dialogBlock(dialog: DialogState): ReasonCode | null {
  if (dialog.state === DIALOG.UNKNOWN) return REASON.HOOKS_NOT_LOADED;
  if (dialog.state !== DIALOG.OPEN) return null;
  return dialog.attention.kind === ATTENTION_KIND.PERMISSION ? REASON.PERMISSION_OPEN : REASON.QUESTION_OPEN;
}

/** Parses `ps -o tty=,stat= -p <pid>`. A "+" in stat means foreground process group. */
export function parseProcessFacts(output: string | null): ProcessFacts | null {
  const line = output?.trim();
  if (!line) return null;
  const [tty, stat] = line.split(/\s+/);
  if (!tty || tty === "??") return { tty: null, foreground: false };
  return { tty, foreground: Boolean(stat?.includes("+")) };
}
