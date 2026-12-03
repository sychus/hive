import { REASON, type ReasonCode } from "@hive/contracts";

export const MAX_MESSAGE_CHARS = 4000;

export type SanitizeResult = { ok: true; text: string } | { ok: false; code: ReasonCode };

// Built from escaped strings on purpose: a literal U+2028 inside a regex literal is a line break.
const LINE_BREAKS = new RegExp("\\r\\n|\\r|\\n|\\u2028|\\u2029", "g");
const CONTROL_CHARS = new RegExp("[\\u0000-\\u001f\\u007f-\\u009f]", "g");

/**
 * Text typed into a terminal must be inert:
 * - C0/C1 control characters (ESC, Ctrl-C, Ctrl-U…) drive the TUI, so they are removed.
 * - Newlines would submit at the first line, so they collapse to spaces.
 * - A leading "!" is Claude Code's shell mode: the rest would run as a command.
 * - A leading "/" is a slash command (e.g. /clear).
 */
export function sanitizeMessage(raw: unknown): SanitizeResult {
  if (typeof raw !== "string") return { ok: false, code: REASON.NOT_TEXT };
  const text = raw.replace(LINE_BREAKS, " ").replace(CONTROL_CHARS, "").replace(/\s+/g, " ").trim();
  if (!text) return { ok: false, code: REASON.EMPTY };
  if (text.startsWith("!")) return { ok: false, code: REASON.SHELL_COMMAND };
  // A leading "/" runs a slash command: "/clear" would wipe the session's conversation.
  if (text.startsWith("/")) return { ok: false, code: REASON.SLASH_COMMAND };
  if (text.length > MAX_MESSAGE_CHARS) return { ok: false, code: REASON.TOO_LONG };
  return { ok: true, text };
}
