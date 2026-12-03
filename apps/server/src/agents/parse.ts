import { AGENT_STATE, type AgentState } from "@hive/contracts";
import { isObject, str } from "../shared/json.ts";

export interface AgentMeta {
  agentType: string;
  description: string;
  finished: boolean;
}

export function parseAgentMeta(raw: unknown): AgentMeta | null {
  if (!isObject(raw)) return null;
  return {
    agentType: str(raw.agentType) ?? "agent",
    description: str(raw.description) ?? "Subagente",
    finished: raw.finished === true,
  };
}

/**
 * A missing `finished` flag does NOT mean running: old metas never got one.
 * Running = parent session online, not finished, and its transcript written recently.
 */
export function agentState(
  meta: AgentMeta,
  parentOnline: boolean,
  transcriptMtimeMs: number | null,
  nowMs: number,
  activeWindowMs: number,
): AgentState {
  if (meta.finished) return AGENT_STATE.DONE;
  if (!parentOnline || transcriptMtimeMs === null) return AGENT_STATE.STALE;
  return nowMs - transcriptMtimeMs <= activeWindowMs ? AGENT_STATE.RUNNING : AGENT_STATE.STALE;
}
