import { THREAD_ROLE, type ThreadMessage, type TokenUsage } from "@hive/contracts";
import { addCost, addUsage, costOf, emptyUsage, isZero, type CostTotal } from "../pricing/pricing.ts";
import { isObject, num, str, type JsonObject } from "../shared/json.ts";
import { promptText, type TicketMention } from "../tickets/tickets.ts";

/** Key-shaped tokens in what the person typed; filtered by the ticket config only when read. */
const KEY_TOKEN = /\b[A-Z][A-Z0-9]{1,9}-\d{1,7}\b/g;
const MENTIONS_KEPT = 50;

interface MessageUsage {
  model: string;
  usage: TokenUsage;
}

/**
 * Advisor calls are billed separately and do NOT appear in the top-level usage:
 * they only show up as `usage.iterations[]` entries of type "advisor_message".
 */
function advisorUsages(raw: unknown): MessageUsage[] {
  if (!isObject(raw) || !Array.isArray(raw.iterations)) return [];
  const out: MessageUsage[] = [];
  for (const it of raw.iterations) {
    if (!isObject(it) || it.type !== "advisor_message") continue;
    const model = str(it.model);
    const usage = readUsage(it);
    if (model && usage && !isZero(usage)) out.push({ model, usage });
  }
  return out;
}

interface PendingActivity {
  counts: Map<string, number>;
  at: string | null;
}

/**
 * Derived state of one transcript. Built line by line so it can be fed
 * incrementally from a FileTail.
 */
export interface TranscriptState {
  /** Keyed by message.id: Claude Code writes one line per content block, each repeating the usage. */
  usageById: Map<string, MessageUsage[]>;
  permissionMode: string | null;
  model: string | null;
  lastActivityAt: string | null;
  /** Ordered thread entries keyed by id so streamed blocks of one message merge. */
  thread: Map<string, ThreadMessage>;
  pending: PendingActivity;
  activitySeq: number;
  /** Ticket-shaped keys the person typed, oldest first (bounded). */
  ticketMentions: TicketMention[];
}

export const createTranscriptState = (): TranscriptState => ({
  usageById: new Map(),
  permissionMode: null,
  model: null,
  lastActivityAt: null,
  thread: new Map(),
  pending: { counts: new Map(), at: null },
  activitySeq: 0,
  ticketMentions: [],
});

function readUsage(raw: unknown): TokenUsage | null {
  if (!isObject(raw)) return null;
  const cacheCreation = isObject(raw.cache_creation) ? raw.cache_creation : null;
  const totalWrite = num(raw.cache_creation_input_tokens) ?? 0;
  const write1h = num(cacheCreation?.ephemeral_1h_input_tokens) ?? 0;
  const write5m = num(cacheCreation?.ephemeral_5m_input_tokens) ?? Math.max(0, totalWrite - write1h);
  return {
    input: num(raw.input_tokens) ?? 0,
    // thinking tokens are already included in output_tokens: never add them again.
    output: num(raw.output_tokens) ?? 0,
    cacheRead: num(raw.cache_read_input_tokens) ?? 0,
    cacheWrite5m: write5m,
    cacheWrite1h: write1h,
  };
}

/** `mcp__claude_ai_Slack__slack_read_channel` → `slack_read_channel`. */
export function prettyToolName(name: string): string {
  if (!name.startsWith("mcp__")) return name;
  return name.split("__").at(-1) || name;
}

const toolCounts = (p: PendingActivity) => [...p.counts.entries()].map(([name, count]) => ({ name, count }));

function flushActivity(state: TranscriptState): void {
  if (state.pending.counts.size === 0) return;
  const id = `activity-${state.activitySeq++}`;
  state.thread.set(id, { id, role: THREAD_ROLE.ACTIVITY, text: "", tools: toolCounts(state.pending), live: false, at: state.pending.at });
  state.pending = { counts: new Map(), at: null };
}

/** User text worth showing: skips tool results, meta lines and harness-injected blocks. */
function userText(o: JsonObject): string | null {
  if (o.isMeta === true || o.isSidechain === true) return null;
  const message = isObject(o.message) ? o.message : null;
  const content = message?.content;
  const texts: string[] = [];
  if (typeof content === "string") texts.push(content);
  if (Array.isArray(content)) {
    for (const block of content) {
      if (isObject(block) && block.type === "text" && typeof block.text === "string") texts.push(block.text);
    }
  }
  const text = texts.join("\n").trim();
  if (!text || text.startsWith("<")) return null;
  return text;
}

export function applyLine(state: TranscriptState, o: JsonObject): void {
  const type = str(o.type);
  const at = str(o.timestamp);

  if (type === "permission-mode") {
    state.permissionMode = str(o.permissionMode) ?? state.permissionMode;
    return;
  }

  if (type === "user") {
    const typed = promptText(o);
    if (typed) {
      for (const [key] of typed.matchAll(KEY_TOKEN)) state.ticketMentions.push({ key, at });
      if (state.ticketMentions.length > MENTIONS_KEPT) state.ticketMentions.splice(0, state.ticketMentions.length - MENTIONS_KEPT);
    }
    const text = userText(o);
    if (!text) return;
    if (at) state.lastActivityAt = at;
    flushActivity(state);
    const id = str(o.uuid) ?? `user-${state.thread.size}`;
    state.thread.set(id, { id, role: THREAD_ROLE.USER, text, tools: [], live: false, at });
    return;
  }

  if (type !== "assistant") return;
  const message = isObject(o.message) ? o.message : null;
  if (!message) return;
  if (at) state.lastActivityAt = at;

  const id = str(message.id);
  const model = str(message.model);
  if (model && !model.startsWith("<")) state.model = model;
  const usage = readUsage(message.usage);
  // Keep the LAST occurrence: later lines of the same message carry the final counts.
  // "<synthetic>" lines are generated by Claude Code itself: no API call, nothing to price.
  if (id && model && usage && !model.startsWith("<")) {
    const entries = isZero(usage) ? [] : [{ model, usage }];
    entries.push(...advisorUsages(message.usage));
    if (entries.length > 0) state.usageById.set(id, entries);
  }

  const content = Array.isArray(message.content) ? message.content : [];
  for (const block of content) {
    if (!isObject(block)) continue;
    if (block.type === "tool_use") {
      const name = prettyToolName(str(block.name) ?? "tool");
      state.pending.counts.set(name, (state.pending.counts.get(name) ?? 0) + 1);
      state.pending.at = at;
    }
    if (block.type === "text" && typeof block.text === "string" && block.text.trim() && id) {
      flushActivity(state);
      const prev = state.thread.get(id);
      const text = prev ? `${prev.text}\n\n${block.text.trim()}` : block.text.trim();
      state.thread.set(id, { id, role: THREAD_ROLE.ASSISTANT, text, tools: [], live: false, at: prev?.at ?? at });
    }
  }
}

export interface TranscriptSummary {
  usage: TokenUsage;
  cost: CostTotal;
  permissionMode: string | null;
  model: string | null;
  lastActivityAt: string | null;
  thread: ThreadMessage[];
  ticketMentions: TicketMention[];
}

export function summarize(state: TranscriptState, threadLimit: number): TranscriptSummary {
  let usage = emptyUsage();
  let cost: CostTotal = { usd: 0, partial: false };
  for (const { model, usage: u } of [...state.usageById.values()].flat()) {
    usage = addUsage(usage, u);
    cost = addCost(cost, costOf(model, u));
  }

  const thread = [...state.thread.values()];
  if (state.pending.counts.size > 0) {
    thread.push({ id: "activity-live", role: THREAD_ROLE.ACTIVITY, text: "", tools: toolCounts(state.pending), live: true, at: state.pending.at });
  }

  return {
    usage,
    cost,
    permissionMode: state.permissionMode,
    model: state.model,
    lastActivityAt: state.lastActivityAt,
    thread: thread.slice(-threadLimit),
    ticketMentions: state.ticketMentions,
  };
}
