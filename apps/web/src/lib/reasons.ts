import { REASON, type ReasonCode } from "@hive/contracts";

/** The server sends codes; this is the only place they become words. */
const TEXT: Record<ReasonCode, string> = {
  [REASON.NOT_TEXT]: "The message must be text.",
  [REASON.EMPTY]: "The message is empty.",
  [REASON.TOO_LONG]: "The message is longer than 4000 characters.",
  [REASON.SHELL_COMMAND]: "A message starting with “!” would run as a shell command. Type it in the terminal instead.",
  [REASON.SLASH_COMMAND]: "Slash commands (like /clear) can't be sent from Hive. Type them in the terminal.",
  [REASON.INVALID_SESSION]: "Invalid session.",
  [REASON.SESSION_NOT_FOUND]: "That session no longer exists.",
  [REASON.SESSION_CLOSED]: "The session is closed: the text would land in the shell.",
  [REASON.NO_TERMINAL]: "Can't find this session's terminal.",
  [REASON.NOT_FOREGROUND]: "Claude isn't the foreground process in its terminal, so Hive won't type there.",
  [REASON.HOOKS_NOT_LOADED]:
    "This session hasn't loaded the hooks yet, so Hive can't tell whether a dialog is open. Type once in its terminal or restart it.",
  [REASON.PERMISSION_OPEN]: "A permission request is open: approve or deny it above first, so a message can't answer it by accident.",
  [REASON.QUESTION_OPEN]: "A question is open. Answer it first (above when Hive shows it, or in the terminal), so a message can't pick an option by accident.",
  [REASON.TAB_NOT_FOUND]: "Can't find this session's iTerm2 tab.",
  [REASON.ITERM_UNAVAILABLE]: "iTerm2 didn't respond. Check that your terminal has Automation permission for iTerm2.",
  [REASON.FORBIDDEN_ORIGIN]: "Request refused: it didn't come from Hive's own page.",
  [REASON.NOT_JSON]: "Request refused: it wasn't JSON.",
  [REASON.UNREACHABLE]: "Can't reach the local server.",
  [REASON.APPROVAL_GONE]: "That request is no longer waiting: it was answered in the terminal or timed out.",
  [REASON.BAD_DECISION]: "Invalid decision.",
  [REASON.BAD_ANSWERS]: "Every question needs an answer from its own options.",
  [REASON.BAD_TICKET]: "That doesn't look like a ticket key (e.g. ATS-847).",
  [REASON.NAME_MISMATCH]: "The name you typed doesn't match the session's name.",
  [REASON.NOT_CLAUDE]: "That process isn't Claude Code anymore, so Hive won't stop it.",
  [REASON.KILL_FAILED]: "The process didn't stop. Close it from its terminal.",
  [REASON.BAD_ATTACHMENT]: "One of the attached files couldn't be read.",
  [REASON.TOO_MANY_ATTACHMENTS]: "Too many files: attach up to 5 per message.",
  [REASON.ATTACHMENT_TOO_BIG]: "A file is too big: 8 MB each, 20 MB in total.",
  [REASON.ATTACHMENT_SAVE_FAILED]: "Hive couldn't save the attached files.",
};

export const reasonText = (code: ReasonCode | undefined | null): string =>
  code ? (TEXT[code] ?? "Something went wrong.") : "Something went wrong.";
