import { readFile } from "node:fs/promises";
import { ATTENTION_KIND, REASON, type Attention, type ReasonCode, type HookEvent, type SessionView, type Snapshot } from "@hive/contracts";
import type { AckStore, HiddenStore, WatchStore } from "../actions/store.ts";
import { showNotification, transitionNotifications, type DesktopNotification } from "../notifications/notify.ts";
import type { ApprovalStore } from "../approvals/store.ts";
import { readAgents } from "../agents/tracker.ts";
import { HOOK_MARKER, TEE_MARKER, config } from "../config.ts";
import { DIALOG, activityFor, deriveAttention, dialogState, type DialogState } from "../events/attention.ts";
import { dialogBlock } from "../actions/preflight.ts";
import { EventStore } from "../events/store.ts";
import { gitInfo } from "../git/git.ts";
import { mergeLimits, readStatuslineRecords } from "../limits/limits.ts";
import { addCost, addUsage, emptyUsage, type CostTotal } from "../pricing/pricing.ts";
import { readSessions, type LiveSession } from "../sessions/registry.ts";
import { TranscriptStore } from "../transcripts/store.ts";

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

  constructor(
    private readonly acks: AckStore,
    private readonly approvals: ApprovalStore,
    private readonly hidden: HiddenStore,
    private readonly watched: WatchStore,
    private readonly notify: (n: DesktopNotification) => void = (n) =>
      showNotification(n, `http://127.0.0.1:${config.webPort}/?session=${encodeURIComponent(n.sessionId)}`),
  ) {}

  /** Previous snapshot's sessions, to notify on transitions only (never on the first build). */
  private previous: Map<string, SessionView> | null = null;

  private async notifyTransitions(snap: Snapshot): Promise<void> {
    const prev = this.previous;
    this.previous = new Map(snap.sessions.map((s) => [s.sessionId, s]));
    // Sessions deleted from Hive on purpose don't announce that they ended.
    const hidden = new Set<string>();
    if (prev) for (const s of prev.values()) if (await this.hidden.isHidden(s.sessionId, s.pid)) hidden.add(s.sessionId);
    for (const n of transitionNotifications(prev, snap.sessions, (s) => hidden.has(s.sessionId))) this.notify(n);
  }

  /** Re-reads events.jsonl and the transcript now; used by actions that must not trust the cached snapshot. */
  async freshDialog(sessionId: string): Promise<DialogState> {
    await this.events.refresh();
    const path = await this.transcripts.pathFor(sessionId);
    const summary = path ? await this.transcripts.summary(sessionId, path, config.threadLimit) : null;
    return dialogState(this.events.forSession(sessionId), summary?.lastActivityAt ?? null);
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

    const views = await Promise.all(sessions.map((s) => this.view(s, statuslineCost.get(s.sessionId) ?? null)));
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
      integrations: { ...integrations, terminal: true },
      events,
    };
  }

  private async view(s: LiveSession, statuslineCostUsd: number | null): Promise<SessionView> {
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
    const dialog = dialogState(events, summary?.lastActivityAt ?? null);
    // Permission/question come from the shared dialog rule; "finished" from the raw signal.
    const raw = deriveAttention(events);
    const pending = dialog.state === DIALOG.OPEN ? dialog.attention : raw?.kind === ATTENTION_KIND.FINISHED ? raw : null;
    const approvals = s.online ? this.approvals.forSession(s.sessionId) : [];
    // A request waiting for a click in Hive is the strongest signal of all.
    const first = approvals[0];
    const attention = first
      ? { kind: ATTENTION_KIND.PERMISSION, message: first.headline, at: first.at }
      : s.online
        ? withoutReviewed(pending, await this.acks.get(s.sessionId))
        : null;
    const activity = activityFor(s.online, s.status, attention);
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
      lastActivityAt: [summary?.lastActivityAt, ...agents.map((a) => a.lastActivityAt)]
        .filter((t): t is string => Boolean(t))
        .sort()
        .at(-1) ?? null,
      usage,
      costUsd: cost.usd,
      costPartial: cost.partial,
      statuslineCostUsd,
      agents,
      thread: summary?.thread ?? [],
      attention,
      approvals,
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
      await this.notifyTransitions(snap);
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
