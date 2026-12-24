/**
 * Shared contract between the local server and the web UI.
 * The server is the only writer; the UI only renders what it receives.
 */

export const ACTIVITY = {
  WORKING: "working",
  IDLE: "idle",
  WAITING_PERMISSION: "waiting_permission",
  WAITING_INPUT: "waiting_input",
  FINISHED: "finished",
  /** Finished its turn asking for a reply or a confirmation. */
  NEEDS_REPLY: "needs_reply",
  /** Finished its turn asking for a go-ahead on something risky (commit, push, delete…). */
  NEEDS_CONFIRMATION: "needs_confirmation",
  /** Busy, but nothing written to any transcript for a while: may be hung, worth a look. */
  STALLED: "stalled",
  OFFLINE: "offline",
} as const;
export type Activity = (typeof ACTIVITY)[keyof typeof ACTIVITY];

export const ATTENTION_KIND = {
  PERMISSION: "permission",
  INPUT: "input",
  FINISHED: "finished",
} as const;
export type AttentionKind = (typeof ATTENTION_KIND)[keyof typeof ATTENTION_KIND];

export const AGENT_STATE = {
  RUNNING: "running",
  DONE: "done",
  STALE: "stale",
} as const;
export type AgentState = (typeof AGENT_STATE)[keyof typeof AGENT_STATE];

export const THREAD_ROLE = {
  USER: "user",
  ASSISTANT: "assistant",
  ACTIVITY: "activity",
} as const;
export type ThreadRole = (typeof THREAD_ROLE)[keyof typeof THREAD_ROLE];

/**
 * Why an action was refused or is unavailable. The server sends codes, never prose:
 * the UI turns them into text in the user's language.
 */
export const REASON = {
  NOT_TEXT: "not_text",
  EMPTY: "empty",
  TOO_LONG: "too_long",
  SHELL_COMMAND: "shell_command",
  SLASH_COMMAND: "slash_command",
  INVALID_SESSION: "invalid_session",
  SESSION_NOT_FOUND: "session_not_found",
  SESSION_CLOSED: "session_closed",
  NO_TERMINAL: "no_terminal",
  NOT_FOREGROUND: "not_foreground",
  HOOKS_NOT_LOADED: "hooks_not_loaded",
  PERMISSION_OPEN: "permission_open",
  QUESTION_OPEN: "question_open",
  TAB_NOT_FOUND: "tab_not_found",
  ITERM_UNAVAILABLE: "iterm_unavailable",
  FORBIDDEN_ORIGIN: "forbidden_origin",
  NOT_JSON: "not_json",
  UNREACHABLE: "unreachable",
  APPROVAL_GONE: "approval_gone",
  BAD_DECISION: "bad_decision",
  BAD_ANSWERS: "bad_answers",
  BAD_TICKET: "bad_ticket",
  NAME_MISMATCH: "name_mismatch",
  NOT_CLAUDE: "not_claude",
  KILL_FAILED: "kill_failed",
  BAD_ATTACHMENT: "bad_attachment",
  TOO_MANY_ATTACHMENTS: "too_many_attachments",
  ATTACHMENT_TOO_BIG: "attachment_too_big",
  ATTACHMENT_SAVE_FAILED: "attachment_save_failed",
} as const;
export type ReasonCode = (typeof REASON)[keyof typeof REASON];

/** Limits for files attached to a message. Shared so the page refuses before uploading. */
export const ATTACHMENT_LIMITS = {
  MAX_FILES: 5,
  MAX_FILE_BYTES: 8 * 1024 * 1024,
  MAX_TOTAL_BYTES: 20 * 1024 * 1024,
} as const;

/** A file sent with a message: its name and its bytes as base64 (the write guard requires JSON). */
export interface AttachmentUpload {
  name: string;
  data: string;
}

export interface TokenUsage {
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite5m: number;
  cacheWrite1h: number;
}

export interface ToolCount {
  name: string;
  count: number;
}

export interface ThreadMessage {
  id: string;
  role: ThreadRole;
  /** Text of user and assistant messages; empty for activity entries. */
  text: string;
  /** Tools used, for activity entries. */
  tools: ToolCount[];
  /** True for the activity entry of the step in progress. */
  live: boolean;
  at: string | null;
}

export interface AgentInfo {
  id: string;
  type: string;
  description: string;
  state: AgentState;
  lastActivityAt: string | null;
  usage: TokenUsage;
  costUsd: number;
  /** True when some usage came from a model without a known price (not counted in costUsd). */
  costPartial: boolean;
}

export interface GitInfo {
  repoName: string;
  repoRoot: string | null;
  branch: string | null;
}

export interface Attention {
  kind: AttentionKind;
  message: string;
  at: string;
}

export const DECISION = { ALLOW: "allow", DENY: "deny" } as const;
export type Decision = (typeof DECISION)[keyof typeof DECISION];

export interface QuestionOption {
  label: string;
  description: string | null;
}

/** One question of an AskUserQuestion call, as Claude asked it. */
export interface QuestionItem {
  question: string;
  /** Short chip Claude gives the question ("Auth method"). */
  header: string | null;
  options: QuestionOption[];
  multiSelect: boolean;
}

/**
 * What the UI sends to answer a question card: question text → the chosen label, or the
 * chosen labels for a multi-select question. The server validates every key and label.
 */
export type QuestionAnswers = Record<string, string | string[]>;

/** A permission request waiting for a click in Hive. Its tool input is held in memory only. */
export interface ApprovalRequest {
  id: string;
  toolName: string;
  /** The exact thing being approved: the command, or the file path for edits. */
  headline: string;
  /** Full tool input, pretty-printed JSON (capped), so nothing is approved blind. */
  detail: string;
  /** Set when Claude is asking questions (AskUserQuestion): the card shows them to answer. */
  questions: QuestionItem[] | null;
  at: string;
}

export interface SessionView {
  pid: number;
  sessionId: string;
  name: string;
  cwd: string;
  git: GitInfo;
  online: boolean;
  activity: Activity;
  /** Raw `status` from the session file, kept for debugging. */
  rawStatus: string | null;
  /** Inferred from `bridgeSessionId`. Unconfirmed until the Phase 0 test. */
  remote: boolean;
  permissionMode: string | null;
  model: string | null;
  version: string | null;
  startedAt: string;
  lastActivityAt: string | null;
  usage: TokenUsage;
  /** Estimated API-equivalent cost, main transcript + subagents, of the usage with a known price. */
  costUsd: number;
  /** True when some usage had no known price and is left out of costUsd. */
  costPartial: boolean;
  /** Claude Code's own cost figure from the status line, when the integration is installed. */
  statuslineCostUsd: number | null;
  agents: AgentInfo[];
  thread: ThreadMessage[];
  attention: Attention | null;
  /** Permission requests that can be approved or denied from Hive right now. */
  approvals: ApprovalRequest[];
  ticket: SessionTicket | null;
  /** Desktop notifications are on for this session (the per-session checkbox). */
  notify: boolean;
  /** Why the composer is disabled for this session, or null when sending is allowed. Re-checked on send. */
  messageBlocked: ReasonCode | null;
}

export interface LimitWindow {
  usedPercentage: number;
  resetsAt: number;
}

export interface PlanLimits {
  fiveHour: LimitWindow | null;
  sevenDay: LimitWindow | null;
  updatedAt: string | null;
}

/** A desktop notification pushed to a page that declared it can show them (SSE event "notification"). */
export interface NotificationEvent {
  sessionId: string;
  title: string;
  subtitle: string;
  message: string;
  /** Waiting on the human: louder than a plain "finished". */
  urgent: boolean;
}

export interface Integrations {
  hooks: boolean;
  statusline: boolean;
  /** The embedded terminal is served (never in demo mode). */
  terminal: boolean;
  /** Its shells run in Hive's own tmux: they survive a closed page and a server restart. */
  terminalPersistent: boolean;
}

export const TICKET_SOURCE = { PINNED: "pinned", PROMPT: "prompt", BRANCH: "branch" } as const;
export type TicketSource = (typeof TICKET_SOURCE)[keyof typeof TICKET_SOURCE];

/** The broad kind of a tracker status, so the UI can color it without knowing your workflow's names. */
export const TICKET_STATUS_CATEGORY = { TODO: "todo", IN_PROGRESS: "in-progress", DONE: "done" } as const;
export type TicketStatusCategory = (typeof TICKET_STATUS_CATEGORY)[keyof typeof TICKET_STATUS_CATEGORY];

/** Where a ticket stands in your tracker right now ("Code Review", "Done"...). */
export interface TicketStatus {
  /** The status as your tracker names it. */
  name: string;
  /** null when the tracker's category isn't one of the three above. */
  category: TicketStatusCategory | null;
}

/** The ticket a session is working on. */
export interface SessionTicket {
  key: string;
  /** Pinned by you, the latest one you typed in a prompt, or the git branch's name. */
  source: TicketSource;
  /** From your config's link template; null without one. */
  url: string | null;
  /** From your tracker, when you configured access; null without it or until the first lookup lands. */
  status: TicketStatus | null;
}

/** One tab of the embedded terminal (a session in Hive's own tmux). */
export interface TerminalTab {
  id: string;
  /** What runs in it and where: "claude · hive", or just the folder for an idle shell. */
  title: string;
  /** Something other than the shell is running: closing the tab would end it. */
  busy: boolean;
}

export interface HookEvent {
  at: string;
  event: string;
  sessionId: string;
  sessionName: string | null;
  detail: string;
}

export interface Snapshot {
  generatedAt: string;
  sessions: SessionView[];
  limits: PlanLimits;
  integrations: Integrations;
  /** The terminal's tabs, oldest first; empty without the tmux backend. */
  terminalTabs: TerminalTab[];
  events: HookEvent[];
}

export interface ActionResponse {
  ok: boolean;
  code?: ReasonCode;
  /** What a delete actually did, for the confirmation toast. */
  deleted?: DeleteOutcome;
}

export const TAB_RESULT = { CLOSED: "closed", KEPT: "kept", NONE: "none" } as const;
export type TabResult = (typeof TAB_RESULT)[keyof typeof TAB_RESULT];

export interface DeleteOutcome {
  /** "hidden" for a session that was already closed; otherwise the signal that stopped it. */
  action: "hidden" | "SIGTERM" | "SIGKILL";
  /** closed: its iTerm2 tab was closed; kept: left open (something else runs there); none: no tab found. */
  tab: TabResult;
}
