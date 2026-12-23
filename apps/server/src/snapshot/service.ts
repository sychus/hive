import { readFile } from "node:fs/promises";
import { AGENT_STATE, ATTENTION_KIND, REASON, TICKET_SOURCE, type SessionTicket, type Attention, type ReasonCode, type HookEvent, type SessionView, type Snapshot } from "@hive/contracts";
import type { AckStore, HiddenStore, TicketStore, WatchStore } from "../actions/store.ts";
import { TicketConfigFile, branchTicket, latestTicket, ticketUrl, type TicketConfig } from "../tickets/tickets.ts";
import { TicketStatusCache } from "../tickets/status.ts";
import { routeNotification, showNotification, transitionNotifications, type DesktopNotification } from "../notifications/notify.ts";
import type { ApprovalStore } from "../approvals/store.ts";
import { readAgents } from "../agents/tracker.ts";
import { HOOK_MARKER, TEE_MARKER, config } from "../config.ts";
import { activityFor, deriveAttention, dialogState, type ActivityOf, type DialogState } from "../events/attention.ts";
import { dialogBlock } from "../actions/preflight.ts";
import { askIn, lastReply } from "../events/asks.ts";
import { EventStore } from "../events/store.ts";
import { gitInfo } from "../git/git.ts";
import { mergeLimits, readStatuslineRecords } from "../limits/limits.ts";
import { addCost, addUsage, emptyUsage, type CostTotal } from "../pricing/pricing.ts";
import { readSessions, type LiveSession } from "../sessions/registry.ts";
import { TranscriptStore } from "../transcripts/store.ts";
import { listTabs } from "../terminal/tmux.ts";
import { homedir } from "node:os";

const later = (a: string | null | undefined, b: string | null | undefined) => (!a ? (b ?? null) : !b ? a : a > b ? a : b);

/**
 * When each agent last moved on: its transcript (the main agent's summary, or the subagent's
 * own file), or the moment Hive itself saw its prompt resolved, whichever is later. The second
 * matters: right after you answer, the transcript only shows a tool result, which isn't proof
 * on its own (a parallel tool's result can land while another prompt still waits).
 */
function activityLookup(
  mainLastAt: string | null,
  agents: { id: string; lastActivityAt: string | null }[],
  resolvedAt: (agentId: string | null) => string | null = () => null,
): ActivityOf {
  const byId = new Map(agents.map((a) => [a.id, a.lastActivityAt]));
  return (agentId) => later(agentId ? (byId.get(agentId) ?? null) : mainLastAt, resolvedAt(agentId));
}

/** A finished turn the human already marked as reviewed is no longer surfaced. */
function withoutReviewed(attention: Attention | null, ackAt: string | null): Attention | null {
  if (attention?.kind !== ATTENTION_KIND.FINISHED || !ackAt) return attention;
  return Date.parse(ackAt) >= Date.parse(attention.at) ? null : attention;
}

/** Same rule as the server's preflight (it re-checks everything at send time). */
function messageBlocked(online: boolean, dialog: DialogState): ReasonCode | null {
  return online ? dialogBlock(dialog) : REASON.SESSION_CLOSED;
}

async function integrationsInstalled(): Promise<{ hooks: boolean; statusline: boolean }> {
  try {
    const settings = await readFile(config.paths.settingsFile, "utf8");
    const statusScript = await readFile(`${config.paths.claudeDir}/statusline.sh`, "utf8").catch(() => "");
    return { hooks: settings.includes(HOOK_MARKER), statusline: statusScript.includes(TEE_MARKER) };
  } catch {
    return { hooks: false, statusline: false };
  }
}

export class SnapshotService {
  private transcripts = new TranscriptStore(config.paths.projectsDir);
  private events = new EventStore(config.paths.eventsFile, config.eventsLimit);
  private listeners = new Set<(s: Snapshot) => void>();
  private last: Snapshot | null = null;
  private lastJson = "";
  private timer: NodeJS.Timeout | null = null;
  private running = false;
  /** sessionId|agent → when Hive saw that agent's prompt resolved (clicked, or answered in the terminal). */
  private resolved = new Map<string, string>();

  /** Wired to ApprovalStore: Hive knows this prompt is closed, don't wait for the transcript. */
  markResolved(sessionId: string, agentId: string | null, at: string): void {
    this.resolved.set(`${sessionId}|${agentId ?? "main"}`, at);
    this.refreshSoon();
  }

  private resolvedFor(sessionId: string) {
    return (agentId: string | null) => this.resolved.get(`${sessionId}|${agentId ?? "main"}`) ?? null;
  }
  private ticketConfig = new TicketConfigFile(config.paths.configFile);
  /** Where each ticket stands in Jira; idle (no network) unless config.json has a `tickets.jira` section. */
  private ticketStatus = new TicketStatusCache();
  private terminalPersistent = false;

  /** Set once at startup, when main.ts knows which terminal backend it got. */
  setTerminalPersistent(value: boolean): void {
    this.terminalPersistent = value;
  }

  constructor(
    private readonly acks: AckStore,
    private readonly approvals: ApprovalStore,
    private readonly hidden: HiddenStore,
    private readonly watched: WatchStore,
    private readonly tickets: TicketStore,
    private readonly notify: (n: DesktopNotification) => void = (n) =>
      showNotification(n, `http://127.0.0.1:${config.webPort}/?session=${encodeURIComponent(n.sessionId)}`),
  ) {}

  /** Open pages that can show notifications themselves; while any exists the system notifier stays quiet. */
  private readonly notificationSinks = new Set<(n: DesktopNotification) => void>();

  subscribeNotifications(sink: (n: DesktopNotification) => void): () => void {
    this.notificationSinks.add(sink);
    return () => this.notificationSinks.delete(sink);
  }

  /** Previous snapshot's sessions, to notify on transitions only (never on the first build). */
  private previous: Map<string, SessionView> | null = null;

  private notifyTransitions(snap: Snapshot): void {
    const prev = this.previous;
    this.previous = new Map(snap.sessions.map((s) => [s.sessionId, s]));
    for (const n of transitionNotifications(prev, snap.sessions)) routeNotification(n, this.notificationSinks, this.notify);
  }

  /** Re-reads events.jsonl and the transcript now; used by actions that must not trust the cached snapshot. */
  async freshDialog(sessionId: string): Promise<DialogState> {
    await this.events.refresh();
    const path = await this.transcripts.pathFor(sessionId);
    const summary = path ? await this.transcripts.summary(sessionId, path, config.threadLimit) : null;
    const agents = path ? await readAgents(path, sessionId, true, this.transcripts, config.agentActiveWindowMs) : [];
    return dialogState(this.events.forSession(sessionId), activityLookup(summary?.lastActivityAt ?? null, agents, this.resolvedFor(sessionId)));
  }

  refreshSoon(): void {
    setTimeout(() => void this.tick(), 150);
  }

  async build(): Promise<Snapshot> {
    await this.events.refresh();
    const [all, statusline, integrations] = await Promise.all([
      readSessions(config.paths.sessionsDir),
      readStatuslineRecords(config.paths.statuslineDir),
      integrationsInstalled(),
    ]);
    // Sessions deleted from Hive stay hidden (same session id AND pid).
    const visible = await Promise.all(all.map(async (s) => ((await this.hidden.isHidden(s.sessionId, s.pid)) ? null : s)));
    const sessions = visible.filter((s): s is LiveSession => s !== null);
    const statuslineCost = new Map(statusline.map((r) => [r.sessionId, r.costUsd]));
    const tickets = await this.ticketConfig.get();

    const views = await Promise.all(sessions.map((s) => this.view(s, statuslineCost.get(s.sessionId) ?? null, tickets)));
    this.transcripts.retain(new Set(views.flatMap((v) => [v.sessionId, ...v.agents.map((a) => `agent:${a.id}`)])));

    const names = new Map(views.map((v) => [v.sessionId, v.name]));
    const events: HookEvent[] = this.events.feed().map((e) => ({
      at: e.at,
      event: e.event,
      sessionId: e.sessionId,
      sessionName: names.get(e.sessionId) ?? null,
      detail: e.message ?? e.toolName ?? e.notificationType ?? "",
    }));

    return {
      generatedAt: new Date().toISOString(),
      sessions: views.sort((a, b) => Number(b.online) - Number(a.online) || b.startedAt.localeCompare(a.startedAt)),
      limits: mergeLimits(statusline),
      integrations: { ...integrations, terminal: true, terminalPersistent: this.terminalPersistent },
      terminalTabs: this.terminalPersistent
        ? await listTabs({ socket: config.terminal.tmuxSocket, conf: config.terminal.tmuxConf }, homedir())
        : [],
      events,
    };
  }

  /** Pinned by hand wins; then the latest ticket typed in a prompt; then the git branch. */
  private async ticketFor(sessionId: string, mentions: { key: string; at: string | null }[], branch: string | null, cfg: TicketConfig): Promise<SessionTicket | null> {
    const pinned = await this.tickets.get(sessionId);
    if (pinned) return this.ticketOf(pinned, TICKET_SOURCE.PINNED, cfg);
    const typed = latestTicket(mentions, cfg);
    if (typed) return this.ticketOf(typed, TICKET_SOURCE.PROMPT, cfg);
    const fromBranch = branchTicket(branch, cfg);
    return fromBranch ? this.ticketOf(fromBranch, TICKET_SOURCE.BRANCH, cfg) : null;
  }

  private ticketOf(key: string, source: SessionTicket["source"], cfg: TicketConfig): SessionTicket {
    return { key, source, url: ticketUrl(key, cfg), status: this.ticketStatus.get(key, cfg.jira) };
  }

  private async view(s: LiveSession, statuslineCostUsd: number | null, ticketConfig: TicketConfig): Promise<SessionView> {
    const [git, path] = await Promise.all([gitInfo(s.cwd), this.transcripts.pathFor(s.sessionId)]);
    const summary = path ? await this.transcripts.summary(s.sessionId, path, config.threadLimit) : null;
    const agents = path
      ? await readAgents(path, s.sessionId, s.online, this.transcripts, config.agentActiveWindowMs)
      : [];

    let usage = summary?.usage ?? emptyUsage();
    let cost: CostTotal = summary?.cost ?? { usd: 0, partial: false };
    for (const a of agents) {
      usage = addUsage(usage, a.usage);
      cost = addCost(cost, a.costUsd);
      if (a.costPartial) cost = { ...cost, partial: true };
    }

    const events = this.events.forSession(s.sessionId);
    const activityOf = activityLookup(summary?.lastActivityAt ?? null, agents, this.resolvedFor(s.sessionId));
    const dialog = dialogState(events, activityOf);
    const pending = deriveAttention(events, activityOf);
    const approvals = s.online ? this.approvals.forSession(s.sessionId) : [];
    // A request waiting for a click in Hive is the strongest signal of all.
    const first = approvals.find((a) => !a.questions) ?? approvals[0];
    const attention = first
      ? // A plan to approve is something to read and answer, not a risky action.
        { kind: first.questions || first.toolName === "ExitPlanMode" ? ATTENTION_KIND.INPUT : ATTENTION_KIND.PERMISSION, message: first.headline, at: first.at }
      : s.online
        ? withoutReviewed(pending, await this.acks.get(s.sessionId))
        : null;
    const lastActivityAt = [summary?.lastActivityAt, ...agents.map((a) => a.lastActivityAt)]
      .filter((t): t is string => Boolean(t))
      .sort()
      .at(-1) ?? null;
    const nowMs = Date.now();
    const activity = activityFor({
      online: s.online,
      rawStatus: s.status,
      attention,
      ask: askIn(lastReply(summary?.thread ?? []) ?? ""),
      workingAgents: agents.filter((a) => a.state !== AGENT_STATE.DONE && a.lastActivityAt && nowMs - Date.parse(a.lastActivityAt) < config.stallMs).length,
      lastActivityAt,
      nowMs,
      stallMs: config.stallMs,
    });
    return {
      pid: s.pid,
      sessionId: s.sessionId,
      name: s.name,
      cwd: s.cwd,
      git,
      online: s.online,
      activity,
      rawStatus: s.status,
      remote: s.bridgeSessionId !== null,
      permissionMode: summary?.permissionMode ?? null,
      model: summary?.model ?? null,
      version: s.version,
      startedAt: new Date(s.startedAt).toISOString(),
      // A session whose work happens in subagents must not look frozen.
      lastActivityAt,
      usage,
      costUsd: cost.usd,
      costPartial: cost.partial,
      statuslineCostUsd,
      agents,
      thread: summary?.thread ?? [],
      attention,
      approvals,
      ticket: await this.ticketFor(s.sessionId, summary?.ticketMentions ?? [], git.branch, ticketConfig),
      notify: await this.watched.has(s.sessionId),
      messageBlocked:
        approvals.length === 0
          ? messageBlocked(s.online, dialog)
          : approvals.some((a) => a.questions)
            ? REASON.QUESTION_OPEN
            : REASON.PERMISSION_OPEN,
    };
  }

  current(): Snapshot | null {
    return this.last;
  }

  subscribe(listener: (s: Snapshot) => void): () => void {
    this.listeners.add(listener);
    if (this.last) listener(this.last);
    return () => this.listeners.delete(listener);
  }

  async tick(): Promise<void> {
    if (this.running) return;
    this.running = true;
    try {
      const snap = await this.build();
      const { generatedAt: _ignored, ...comparable } = snap;
      const json = JSON.stringify(comparable);
      this.last = snap;
      this.notifyTransitions(snap);
      if (json !== this.lastJson) {
        this.lastJson = json;
        for (const l of this.listeners) l(snap);
      }
    } catch (error) {
      console.error("[snapshot] build failed:", error);
    } finally {
      this.running = false;
    }
  }

  start(): void {
    void this.tick();
    this.timer = setInterval(() => void this.tick(), config.pollMs);
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
  }
}
