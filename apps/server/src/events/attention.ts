import { ACTIVITY, ATTENTION_KIND, type Activity, type Attention } from "@hive/contracts";
import { isObject, str } from "../shared/json.ts";
import { ASK, type Ask } from "./asks.ts";

/** One line of events.jsonl, as written by scripts/hook.sh. */
export interface RawHookEvent {
  at: string;
  event: string;
  sessionId: string;
  notificationType: string | null;
  message: string | null;
  toolName: string | null;
  /** Set when a subagent fired the hook (null = the session's main agent). */
  agentId: string | null;
  agentType: string | null;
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
    agentId: str(raw.agent_id) || null,
    agentType: str(raw.agent_type) || null,
  };
}

/** A prompt in the terminal waiting on the human, and which agent raised it. */
export interface PendingPrompt {
  agentId: string | null;
  agentType: string | null;
  attention: Attention;
}

/** When each agent last wrote to its transcript (null id = the main agent). */
export type ActivityOf = (agentId: string | null) => string | null;
const noActivity: ActivityOf = () => null;

const MAIN = "main";
/** Claude Code's generic "needs your permission" notice follows a request by a few seconds. */
const NOTICE_WINDOW_MS = 30_000;

/**
 * AskUserQuestion and ExitPlanMode also arrive as PermissionRequest (measured on 2.1.336), but
 * for the human they are a question and a plan to approve, not a permission.
 */
function dialogFor(e: RawHookEvent): Attention | null {
  if (e.toolName === "AskUserQuestion") return { kind: ATTENTION_KIND.INPUT, message: "Asked you a question", at: e.at };
  if (e.toolName === "ExitPlanMode") return { kind: ATTENTION_KIND.INPUT, message: "Waiting for you to approve the plan", at: e.at };
  return null;
}

function requestAttention(e: RawHookEvent): Attention {
  return dialogFor(e) ?? { kind: ATTENTION_KIND.PERMISSION, message: e.toolName ? `Wants to use ${e.toolName}` : "Asking for permission to continue", at: e.at };
}

/**
 * Notifications that need the human. `idle_prompt` ("finished ~60 s ago and you haven't typed")
 * does NOT: every quiet session gets one. `permission_prompt` is handled by the caller.
 */
function classifyNotification(e: RawHookEvent): Attention | null {
  const type = e.notificationType ?? "";
  if (type === "elicitation_dialog" || type === "elicitation_url_dialog" || type === "agent_needs_input") {
    return { kind: ATTENTION_KIND.INPUT, message: e.message || "Waiting for your answer", at: e.at };
  }
  return null;
}

/**
 * Every prompt still open, ONE PER AGENT, so parallel subagents can't hide each other.
 * Measured on 2.1.336 with two background subagents:
 * - A subagent's hooks carry its agent_id; the main agent's carry none.
 * - When a background subagent finishes, Claude injects its result as a user turn, which fires
 *   UserPromptSubmit. That resolves only the MAIN agent's prompt, never a subagent's.
 * - A subagent's prompt ends with its SubagentStop, or when its own transcript moves on (the
 *   tool result is written only after the human answers; nothing is written while it waits).
 */
export function pendingPrompts(events: RawHookEvent[], activityOf: ActivityOf = noActivity): PendingPrompt[] {
  const pending = new Map<string, PendingPrompt>();
  let lastRequestAt = Number.NEGATIVE_INFINITY;
  for (const e of events) {
    const key = e.agentId ?? MAIN;
    switch (e.event) {
      case "SessionStart":
        pending.clear();
        break;
      case "UserPromptSubmit":
      case "Stop":
        pending.delete(MAIN);
        break;
      case "PostToolUse":
        pending.delete(key);
        break;
      case "SubagentStop":
        if (e.agentId) pending.delete(e.agentId);
        break;
      case "PermissionRequest":
        lastRequestAt = Date.parse(e.at);
        pending.set(key, { agentId: e.agentId, agentType: e.agentType, attention: requestAttention(e) });
        break;
      case "PreToolUse": {
        const dialog = dialogFor(e);
        if (dialog) pending.set(key, { agentId: e.agentId, agentType: e.agentType, attention: dialog });
        break;
      }
      case "Notification": {
        if (e.notificationType === "permission_prompt") {
          // The generic notice after a request belongs to that request (whatever it was). Alone,
          // with no request before it (no PermissionRequest hook installed), it is the signal.
          if (Date.parse(e.at) - lastRequestAt > NOTICE_WINDOW_MS && pending.size === 0) {
            pending.set(MAIN, { agentId: null, agentType: null, attention: { kind: ATTENTION_KIND.PERMISSION, message: e.message || "Asking for permission to continue", at: e.at } });
          }
          break;
        }
        const a = classifyNotification(e);
        if (a) pending.set(MAIN, { agentId: null, agentType: null, attention: a });
        break;
      }
    }
  }
  // The transcript of the agent that asked moved on after the request: it was answered.
  return [...pending.values()].filter((p) => {
    const last = activityOf(p.agentId);
    return !(last && Date.parse(last) > Date.parse(p.attention.at));
  });
}

/** The one prompt to show first: permissions before questions, then the oldest. */
export function topPrompt(prompts: PendingPrompt[]): Attention | null {
  if (prompts.length === 0) return null;
  const rank = (p: PendingPrompt) => (p.attention.kind === ATTENTION_KIND.PERMISSION ? 0 : 1);
  const [first] = [...prompts].sort((a, b) => rank(a) - rank(b) || a.attention.at.localeCompare(b.attention.at));
  const who = first!.agentType ? `${first!.agentType} agent · ` : "";
  const more = prompts.length > 1 ? ` (+${prompts.length - 1} more waiting)` : "";
  return { ...first!.attention, message: `${who}${first!.attention.message}${more}` };
}

/** "Finished its turn": the main agent's last Stop, with nothing typed or started after it. */
function finishedTurn(events: RawHookEvent[]): Attention | null {
  for (let i = events.length - 1; i >= 0; i--) {
    const e = events[i]!;
    if (e.event === "UserPromptSubmit" || e.event === "SessionStart") return null;
    if (e.event === "Stop" && !e.agentId) return { kind: ATTENTION_KIND.FINISHED, message: "Finished its turn", at: e.at };
  }
  return null;
}

/** What the session wants from the human now: the top open prompt, else a finished turn. */
export function deriveAttention(events: RawHookEvent[], activityOf: ActivityOf = noActivity): Attention | null {
  return topPrompt(pendingPrompts(events, activityOf)) ?? finishedTurn(events);
}

/**
 * The single rule for "a dialog may be open in the terminal", used by BOTH the UI
 * (composer disabled) and the server (send refused), so they never disagree.
 * - No hook event at all → the session never proved it loaded the hooks: we can't know.
 * - Open while ANY agent has a prompt open: a message could answer a subagent's dialog too.
 */
export const DIALOG = { NONE: "none", OPEN: "open", UNKNOWN: "unknown" } as const;
export type DialogState = { state: typeof DIALOG.NONE } | { state: typeof DIALOG.UNKNOWN } | { state: typeof DIALOG.OPEN; attention: Attention };

export function dialogState(events: RawHookEvent[], activityOf: ActivityOf = noActivity): DialogState {
  if (events.length === 0) return { state: DIALOG.UNKNOWN };
  const top = topPrompt(pendingPrompts(events, activityOf));
  return top ? { state: DIALOG.OPEN, attention: top } : { state: DIALOG.NONE };
}

export interface ActivityFacts {
  online: boolean;
  /** `status` from the session file: "busy" while the main agent works. */
  rawStatus: string | null;
  attention: Attention | null;
  /** What the finished turn ended asking the human for. */
  ask: Ask;
  /** Subagents not finished and active within the stall window (they may run in the background). */
  workingAgents: number;
  /** Latest transcript activity across the main agent and its subagents. */
  lastActivityAt: string | null;
  nowMs: number;
  stallMs: number;
}

/**
 * The session's state, one rule per row, first match wins:
 * offline → waiting on you (permission, then answer) → working, or stalled when nothing moved
 * for `stallMs` → finished its turn → idle. Background subagents still working keep a session
 * "working" even after the main agent's Stop (it stops before they do).
 */
export function activityFor(f: ActivityFacts): Activity {
  if (!f.online) return ACTIVITY.OFFLINE;
  if (f.attention?.kind === ATTENTION_KIND.PERMISSION) return ACTIVITY.WAITING_PERMISSION;
  if (f.attention?.kind === ATTENTION_KIND.INPUT) return ACTIVITY.WAITING_INPUT;
  if (f.rawStatus === "busy") {
    const quietMs = f.lastActivityAt ? f.nowMs - Date.parse(f.lastActivityAt) : 0;
    return quietMs > f.stallMs ? ACTIVITY.STALLED : ACTIVITY.WORKING;
  }
  if (f.workingAgents > 0) return ACTIVITY.WORKING;
  if (f.attention?.kind === ATTENTION_KIND.FINISHED) {
    if (f.ask === ASK.CONFIRMATION) return ACTIVITY.NEEDS_CONFIRMATION;
    return f.ask === ASK.REPLY ? ACTIVITY.NEEDS_REPLY : ACTIVITY.FINISHED;
  }
  return ACTIVITY.IDLE;
}
