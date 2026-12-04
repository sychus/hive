import { ACTIVITY, ATTENTION_KIND, type Activity, type Attention } from "@hive/contracts";
import { isObject, str } from "../shared/json.ts";

/** One line of events.jsonl, as written by scripts/hook.sh. */
export interface RawHookEvent {
  at: string;
  event: string;
  sessionId: string;
  notificationType: string | null;
  message: string | null;
  toolName: string | null;
}

export function parseHookEvent(raw: unknown): RawHookEvent | null {
  if (!isObject(raw)) return null;
  const at = str(raw.at);
  const event = str(raw.event);
  const sessionId = str(raw.session_id);
  if (!at || !event || !sessionId) return null;
  return {
    at,
    event,
    sessionId,
    notificationType: str(raw.notification_type),
    message: str(raw.message),
    toolName: str(raw.tool_name),
  };
}

/** Events that mean the human acted, so any earlier pending attention is resolved. */
const RESOLVING = new Set(["UserPromptSubmit", "SessionStart", "PostToolUse"]);

function classifyNotification(e: RawHookEvent): Attention | null {
  const type = e.notificationType ?? "";
  const message = e.message ?? "";
  if (type === "permission_prompt") {
    return { kind: ATTENTION_KIND.PERMISSION, message: message || "Asking for permission to continue", at: e.at };
  }
  // Documented types (hooks.md): MCP elicitation forms/URLs and a background agent waiting
  // need the human. `idle_prompt` ("finished ~60 s ago and you haven't typed") does NOT:
  // every quiet session gets one.
  if (type === "elicitation_dialog" || type === "elicitation_url_dialog" || type === "agent_needs_input") {
    return { kind: ATTENTION_KIND.INPUT, message: message || "Waiting for your answer", at: e.at };
  }
  return null;
}

/**
 * The newest relevant hook event decides (signals per hooks.md; confirm in the Phase 0 test):
 * - PermissionRequest / Notification(permission_prompt) → waiting for approval.
 * - PreToolUse(AskUserQuestion | ExitPlanMode) / Notification(elicitation_*, agent_needs_input) → waiting for an answer.
 * - Notification(idle_prompt) → ignored: not a request to the human.
 * - Stop → finished its turn, until the next prompt.
 */
/**
 * AskUserQuestion and ExitPlanMode also arrive as PermissionRequest (measured on 2.1.336), but
 * for the human they are a question and a plan to approve, not a permission.
 */
function dialogFor(e: RawHookEvent): Attention | null {
  if (e.toolName === "AskUserQuestion") return { kind: ATTENTION_KIND.INPUT, message: "Asked you a question", at: e.at };
  if (e.toolName === "ExitPlanMode") return { kind: ATTENTION_KIND.INPUT, message: "Waiting for you to approve the plan", at: e.at };
  return null;
}

/** The PermissionRequest a notification at index `i` belongs to, unless the human acted in between. */
function precedingRequest(events: RawHookEvent[], i: number): RawHookEvent | null {
  for (let j = i - 1; j >= 0; j--) {
    const e = events[j];
    if (!e || RESOLVING.has(e.event) || e.event === "Stop") return null;
    if (e.event === "PermissionRequest") return e;
  }
  return null;
}

export function deriveAttention(events: RawHookEvent[]): Attention | null {
  for (let i = events.length - 1; i >= 0; i--) {
    const e = events[i];
    if (!e) continue;
    if (RESOLVING.has(e.event)) return null;
    if (e.event === "PermissionRequest") {
      const dialog = dialogFor(e);
      if (dialog) return dialog;
    }
    if (e.event === "PermissionRequest") {
      return { kind: ATTENTION_KIND.PERMISSION, message: e.toolName ? `Wants to use ${e.toolName}` : "Asking for permission to continue", at: e.at };
    }
    if (e.event === "PreToolUse" && e.toolName === "AskUserQuestion") {
      return { kind: ATTENTION_KIND.INPUT, message: "Asked you a question", at: e.at };
    }
    if (e.event === "PreToolUse" && e.toolName === "ExitPlanMode") {
      return { kind: ATTENTION_KIND.INPUT, message: "Waiting for you to approve the plan", at: e.at };
    }
    if (e.event === "Notification") {
      // Claude Code sends a generic "needs your permission" notice a few seconds after ANY
      // PermissionRequest, questions and plans included: it inherits what that request was.
      if (e.notificationType === "permission_prompt") {
        const origin = precedingRequest(events, i);
        const dialog = origin ? dialogFor(origin) : null;
        if (dialog) return { ...dialog, at: e.at };
      }
      const a = classifyNotification(e);
      if (a) return a;
      continue;
    }
    if (e.event === "Stop") {
      return { kind: ATTENTION_KIND.FINISHED, message: "Finished its turn", at: e.at };
    }
  }
  return null;
}

/**
 * The single rule for "a dialog may be open in the terminal", used by BOTH the UI
 * (composer disabled) and the server (send refused), so they never disagree.
 * - No hook event at all → the session never proved it loaded the hooks: we can't know.
 * - A pending permission/question is resolved once the transcript moved on after it.
 */
export const DIALOG = { NONE: "none", OPEN: "open", UNKNOWN: "unknown" } as const;
export type DialogState = { state: typeof DIALOG.NONE } | { state: typeof DIALOG.UNKNOWN } | { state: typeof DIALOG.OPEN; attention: Attention };

export function dialogState(events: RawHookEvent[], transcriptLastAt: string | null): DialogState {
  if (events.length === 0) return { state: DIALOG.UNKNOWN };
  const attention = deriveAttention(events);
  if (!attention || attention.kind === ATTENTION_KIND.FINISHED) return { state: DIALOG.NONE };
  if (transcriptLastAt && Date.parse(transcriptLastAt) > Date.parse(attention.at)) return { state: DIALOG.NONE };
  return { state: DIALOG.OPEN, attention };
}

export function activityFor(online: boolean, rawStatus: string | null, attention: Attention | null): Activity {
  if (!online) return ACTIVITY.OFFLINE;
  if (attention?.kind === ATTENTION_KIND.PERMISSION) return ACTIVITY.WAITING_PERMISSION;
  if (attention?.kind === ATTENTION_KIND.INPUT) return ACTIVITY.WAITING_INPUT;
  if (rawStatus === "busy") return ACTIVITY.WORKING;
  if (attention?.kind === ATTENTION_KIND.FINISHED) return ACTIVITY.FINISHED;
  return ACTIVITY.IDLE;
}
