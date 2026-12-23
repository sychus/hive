import {
  ACTIVITY,
  AGENT_STATE,
  ATTENTION_KIND,
  REASON,
  THREAD_ROLE,
  type AgentInfo,
  type HookEvent,
  type SessionView,
  type Snapshot,
  type TerminalTab,
  type ThreadMessage,
  type TokenUsage,
} from "@hive/contracts";
import type { ActionResult } from "../actions/service.ts";
import type { Actions } from "../http/app.ts";

/**
 * Demo mode (`pnpm demo`): invented sessions that keep moving, for screenshots and for
 * trying Hive without any Claude Code session running. Nothing here touches the disk,
 * the terminal or real sessions. Every name, project and message is made up.
 */

const ago = (now: number, min: number) => new Date(now - min * 60_000).toISOString();

const usage = (k: number): TokenUsage => ({
  input: Math.round(k * 40),
  output: Math.round(k * 950),
  cacheRead: Math.round(k * 14_000),
  cacheWrite5m: Math.round(k * 600),
  cacheWrite1h: Math.round(k * 900),
});

let seq = 0;
const msg = (role: ThreadMessage["role"], at: string, text: string): ThreadMessage => ({
  id: `demo-${seq++}`,
  role,
  text,
  tools: [],
  live: false,
  at,
});
const tools = (at: string, list: [string, number][], live = false): ThreadMessage => ({
  id: `demo-${seq++}`,
  role: THREAD_ROLE.ACTIVITY,
  text: "",
  tools: list.map(([name, count]) => ({ name, count })),
  live,
  at,
});

const agent = (
  now: number,
  id: string,
  type: string,
  description: string,
  state: AgentInfo["state"],
  minAgo: number,
  k: number,
): AgentInfo => ({
  id,
  type,
  description,
  state,
  lastActivityAt: ago(now, minAgo),
  usage: usage(k),
  costUsd: k * 0.6,
  costPartial: false,
});

function base(now: number, s: Partial<SessionView> & Pick<SessionView, "name" | "pid">): SessionView {
  return {
    sessionId: `00000000-0000-4000-8000-${String(s.pid).padStart(12, "0")}`,
    cwd: `/Users/you/code/${s.name}`,
    git: { repoName: s.name, repoRoot: `/Users/you/code/${s.name}`, branch: "main" },
    ticket: null,
    online: true,
    activity: ACTIVITY.IDLE,
    rawStatus: "idle",
    remote: false,
    permissionMode: "default",
    model: "claude-opus-5-5",
    version: "2.1.335",
    startedAt: ago(now, 120),
    lastActivityAt: ago(now, 3),
    usage: usage(20),
    costUsd: 12,
    costPartial: false,
    statuslineCostUsd: null,
    agents: [],
    thread: [],
    attention: null,
    approvals: [],
    notify: false,
    messageBlocked: null,
    ...s,
  };
}

/**
 * Clicks in the demo change the sessions the way the real flow would: a decided request leaves
 * the session, which goes back to work and later finishes its turn; a reviewed turn goes idle.
 */
type Decision = { decision: "allow" | "deny"; answers?: Record<string, string>; at: number };
const decisions = new Map<string, Decision>();
const reviewed = new Map<string, number>();
let onChange: () => void = () => {};

function applyClicks(now: number, s: SessionView): SessionView {
  const d = s.approvals[0] ? decisions.get(s.approvals[0].id) : undefined;
  let out = s;
  if (d) {
    const elapsed = now - d.at;
    const base = { ...s, approvals: [], attention: null, messageBlocked: null, lastActivityAt: new Date(d.at).toISOString() };
    const workFor = d.decision === "deny" ? 4000 : 9000;
    const finishedAt = new Date(d.at + workFor).toISOString();
    if (s.name === "reviewer") {
      const text =
        d.decision === "allow"
          ? "Merged #482 into main with a squash commit. CI on main is green."
          : "Understood, I won't merge. My note on `useFilters.ts` is posted; #482 is ready when you are.";
      out =
        elapsed < workFor
          ? { ...base, activity: ACTIVITY.WORKING, rawStatus: "busy", thread: [...s.thread, tools(base.lastActivityAt, [["Bash", 1]], true)] }
          : {
              ...base,
              lastActivityAt: finishedAt,
              activity: ACTIVITY.FINISHED,
              attention: { kind: ATTENTION_KIND.FINISHED, message: "Finished its turn", at: finishedAt },
              thread: [...s.thread, tools(base.lastActivityAt, [["Bash", 1]]), msg(THREAD_ROLE.ASSISTANT, finishedAt, text)],
            };
    } else {
      const picks = Object.values(d.answers ?? {}).map((p) => String(p).replace(/,(?=\S)/g, ", "));
      const text =
        d.decision === "allow" && picks.length
          ? `Got it: ${picks.join("; ")}. Writing the guide now.`
          : "Okay, I'll draft it my way and you can review it.";
      out = {
        ...base,
        activity: ACTIVITY.WORKING,
        rawStatus: "busy",
        lastActivityAt: new Date(now).toISOString(),
        thread: [...s.thread, msg(THREAD_ROLE.ASSISTANT, base.lastActivityAt, text), tools(base.lastActivityAt, [["Read", 4], ["Write", 2]], true)],
      };
    }
  }
  if (reviewed.has(out.sessionId) && out.activity === ACTIVITY.FINISHED) {
    out = { ...out, activity: ACTIVITY.IDLE, attention: null };
  }
  return out;
}

export function demoSnapshot(now: number, tick: number): Snapshot {
  seq = 0;
  const grow = 1 + tick * 0.004;

  const sessions: SessionView[] = [
    base(now, {
      name: "reviewer",
      ticket: { key: "WEB-482", source: "prompt", url: "https://example.atlassian.net/browse/WEB-482", status: { name: "In Progress", category: "in-progress" } },
      pid: 41210,
      notify: true,
      cwd: "/Users/you/code/web-dashboard",
      git: { repoName: "web-dashboard", repoRoot: "/Users/you/code/web-dashboard", branch: "main" },
      activity: ACTIVITY.WAITING_PERMISSION,
      rawStatus: "idle",
      remote: true,
      startedAt: ago(now, 312),
      lastActivityAt: ago(now, 2),
      usage: usage(41),
      costUsd: 9.75,
      attention: { kind: ATTENTION_KIND.PERMISSION, message: "gh pr merge 482 --squash", at: ago(now, 2) },
      approvals: [
        {
          id: "00000000-0000-4000-8000-0000000000a1",
          toolName: "Bash",
          headline: "gh pr merge 482 --squash",
          detail: JSON.stringify({ command: "gh pr merge 482 --squash", description: "Merge PR #482 with a squash commit" }, null, 2),
          questions: null,
          at: ago(now, 2),
        },
      ],
      messageBlocked: REASON.PERMISSION_OPEN,
      agents: [agent(now, "a1", "general-purpose", "Review test coverage of PR #482", AGENT_STATE.DONE, 9, 6)],
      thread: [
        msg(THREAD_ROLE.USER, ago(now, 14), "Review PR #482 and merge it if everything passes"),
        tools(ago(now, 12), [["Read", 14], ["Bash", 3], ["Grep", 2]]),
        msg(
          THREAD_ROLE.ASSISTANT,
          ago(now, 3),
          "All 40 tests pass and I found nothing blocking. One small note on a variable name in `useFilters.ts`, left as a comment. Merging now.",
        ),
      ],
    }),
    base(now, {
      name: "api-gateway",
      ticket: { key: "PAY-2031", source: "branch", url: "https://example.atlassian.net/browse/PAY-2031", status: { name: "RTA - OTS", category: "in-progress" } },
      pid: 38112,
      notify: true,
      cwd: "/Users/you/code/payments-api",
      git: { repoName: "payments-api", repoRoot: "/Users/you/code/payments-api", branch: "feat/idempotency-keys" },
      activity: ACTIVITY.WORKING,
      rawStatus: "busy",
      remote: true,
      permissionMode: "auto",
      startedAt: ago(now, 186),
      lastActivityAt: ago(now, 0),
      usage: usage(118 * grow),
      costUsd: 31.4 * grow,
      statuslineCostUsd: 32.1 * grow,
      agents: [
        agent(now, "b1", "coding-agent", "Implement idempotency middleware", AGENT_STATE.RUNNING, 0, 22 * grow),
        agent(now, "b2", "general-purpose", "Run the integration suite against the diff", AGENT_STATE.RUNNING, 0, 9 * grow),
        agent(now, "b3", "Explore", "Map every call site of chargeCard()", AGENT_STATE.DONE, 21, 5),
      ],
      thread: [
        msg(THREAD_ROLE.USER, ago(now, 26), "Add idempotency keys to POST /charges, then run the integration suite again"),
        msg(
          THREAD_ROLE.ASSISTANT,
          ago(now, 24),
          "On it. An explorer agent is mapping every caller of chargeCard() first, so the middleware covers all of them.",
        ),
        tools(ago(now, 21), [["Agent", 1], ["Read", 6]]),
        msg(
          THREAD_ROLE.ASSISTANT,
          ago(now, 6),
          "Found 7 call sites. Middleware is in place; the generator is wiring the Redis store while a second agent runs the suite.",
        ),
        tools(ago(now, 0), [["Edit", 4], ["Bash", 2], ["Agent", 1]], true),
      ],
    }),
    base(now, {
      name: "docs-writer",
      ticket: { key: "DS-118", source: "pinned", url: "https://example.atlassian.net/browse/DS-118", status: { name: "Backlog", category: "todo" } },
      pid: 39877,
      cwd: "/Users/you/code/design-system",
      git: { repoName: "design-system", repoRoot: "/Users/you/code/design-system", branch: "docs/tokens-v2" },
      activity: ACTIVITY.WAITING_INPUT,
      model: "claude-sonnet-5-5",
      startedAt: ago(now, 47),
      lastActivityAt: ago(now, 5),
      usage: usage(12),
      costUsd: 1.9,
      attention: { kind: ATTENTION_KIND.INPUT, message: "Asked you a question", at: ago(now, 5) },
      approvals: [
        {
          id: "00000000-0000-4000-8000-0000000000b1",
          toolName: "AskUserQuestion",
          headline: "How should the migration guide be structured?",
          detail: "{}",
          questions: [
            {
              question: "How should the migration guide be structured?",
              header: "Structure",
              multiSelect: false,
              options: [
                { label: "One page per component", description: "Each component lists its own v1 → v2 token changes" },
                { label: "Single mapping table", description: "One table mapping every v1 token to its v2 name" },
              ],
            },
            {
              question: "Which sections should it include?",
              header: "Sections",
              multiSelect: true,
              options: [
                { label: "Codemod", description: "How to run the automatic rename" },
                { label: "Breaking changes", description: "Tokens removed without a replacement" },
                { label: "FAQ", description: null },
              ],
            },
          ],
          at: ago(now, 5),
        },
      ],
      messageBlocked: REASON.QUESTION_OPEN,
      thread: [
        msg(THREAD_ROLE.USER, ago(now, 11), "Write the migration guide for the v2 color tokens"),
        tools(ago(now, 9), [["Read", 8], ["Glob", 2]]),
        msg(
          THREAD_ROLE.ASSISTANT,
          ago(now, 5),
          "There are two ways to structure this: one page per component, or a single table mapping every v1 token to v2. Which do you prefer?",
        ),
      ],
    }),
    base(now, {
      name: "migrations",
      pid: 40553,
      cwd: "/Users/you/code/billing-service",
      git: { repoName: "billing-service", repoRoot: "/Users/you/code/billing-service", branch: "chore/split-invoices-table" },
      activity: ACTIVITY.FINISHED,
      permissionMode: "acceptEdits",
      startedAt: ago(now, 95),
      lastActivityAt: ago(now, 18),
      usage: usage(33),
      costUsd: 6.2,
      attention: { kind: ATTENTION_KIND.FINISHED, message: "Finished its turn", at: ago(now, 18) },
      agents: [agent(now, "c1", "Plan", "Plan the zero-downtime table split", AGENT_STATE.DONE, 40, 4)],
      thread: [
        msg(THREAD_ROLE.USER, ago(now, 52), "Split the invoices table without downtime"),
        tools(ago(now, 30), [["Write", 3], ["Bash", 5]]),
        msg(
          THREAD_ROLE.ASSISTANT,
          ago(now, 18),
          "Done: three migrations (add, backfill in batches of 5k, swap). Dry run against a prod snapshot took 4m12s with no locks over 200 ms.",
        ),
      ],
    }),
    base(now, {
      name: "e2e-runner",
      pid: 42901,
      cwd: "/Users/you/code/mobile-app",
      git: { repoName: "mobile-app", repoRoot: "/Users/you/code/mobile-app", branch: "main" },
      activity: ACTIVITY.IDLE,
      permissionMode: "plan",
      model: "claude-haiku-5-5",
      startedAt: ago(now, 64),
      lastActivityAt: ago(now, 31),
      usage: usage(4),
      costUsd: 0.08,
      thread: [
        msg(THREAD_ROLE.USER, ago(now, 40), "Which e2e specs are flaky this week?"),
        tools(ago(now, 36), [["Bash", 2], ["Read", 3]]),
        msg(THREAD_ROLE.ASSISTANT, ago(now, 31), "Two: checkout.spec (timing on the payment sheet) and onboarding.spec (a font load race)."),
      ],
    }),
    base(now, {
      name: "spike-search",
      pid: 37004,
      cwd: "/Users/you/code/search-poc",
      git: { repoName: "search-poc", repoRoot: "/Users/you/code/search-poc", branch: "spike/vector-index" },
      online: false,
      activity: ACTIVITY.OFFLINE,
      rawStatus: null,
      startedAt: ago(now, 400),
      lastActivityAt: ago(now, 170),
      usage: usage(25),
      costUsd: 7.3,
      messageBlocked: REASON.SESSION_CLOSED,
      thread: [msg(THREAD_ROLE.ASSISTANT, ago(now, 170), "Benchmark done: the HNSW index answers p95 in 38 ms at 2M vectors.")],
    }),
  ];

  for (let i = 0; i < sessions.length; i++) sessions[i] = applyClicks(now, sessions[i]!);
  const names = Object.fromEntries(sessions.map((s) => [s.name, s.sessionId]));
  const event = (min: number, ev: string, name: string, detail: string): HookEvent => ({
    at: ago(now, min),
    event: ev,
    sessionId: names[name] ?? name,
    sessionName: name,
    detail,
  });

  return {
    generatedAt: new Date(now).toISOString(),
    sessions,
    limits: {
      fiveHour: { usedPercentage: Math.min(99, 62 + tick * 0.05), resetsAt: Math.round(now / 1000) + 108 * 60 },
      sevenDay: { usedPercentage: 41, resetsAt: Math.round(now / 1000) + 4 * 24 * 3600 },
      updatedAt: ago(now, 0),
    },
    integrations: { hooks: true, statusline: true, terminal: false, terminalPersistent: false },
    terminalTabs: [],
    events: [
      event(0, "SubagentStop", "api-gateway", "Explore"),
      event(2, "PermissionRequest", "reviewer", "Bash"),
      event(5, "PreToolUse", "docs-writer", "AskUserQuestion"),
      event(14, "UserPromptSubmit", "reviewer", ""),
      event(18, "Stop", "migrations", ""),
      event(26, "UserPromptSubmit", "api-gateway", ""),
      event(31, "Stop", "e2e-runner", ""),
      event(47, "SessionStart", "docs-writer", ""),
    ],
  };
}

/** Same surface as SnapshotService, fed by the fixture and nudged every 2 s so it looks alive. */
export class DemoSource {
  private tick = 0;
  private listeners = new Set<(s: Snapshot) => void>();
  private last = demoSnapshot(Date.now(), 0);
  private timer: NodeJS.Timeout | null = null;

  /** With HIVE_DEMO_TERMINAL=1, the demo shows a real terminal on its own tmux socket. */
  constructor(private readonly tabs: (() => Promise<TerminalTab[]>) | null = null) {}

  private async rebuild(): Promise<void> {
    const snap = demoSnapshot(Date.now(), this.tick);
    if (this.tabs) {
      snap.integrations = { ...snap.integrations, terminal: true, terminalPersistent: true };
      snap.terminalTabs = await this.tabs();
    }
    this.last = snap;
    for (const l of this.listeners) l(this.last);
  }

  current(): Snapshot {
    return this.last;
  }

  async build(): Promise<Snapshot> {
    return this.last;
  }

  /** The demo never produces notifications. */
  subscribeNotifications(): () => void {
    return () => {};
  }

  /** Nothing to re-read in demo mode: the snapshot is synthetic. */
  refreshSoon(): void {}

  subscribe(listener: (s: Snapshot) => void): () => void {
    this.listeners.add(listener);
    listener(this.last);
    return () => this.listeners.delete(listener);
  }

  start(): void {
    onChange = () => void this.rebuild();
    void this.rebuild();
    this.timer = setInterval(() => {
      this.tick += 1;
      void this.rebuild();
    }, 2000);
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
  }
}

/** Demo actions never touch a terminal: they answer like the real ones would. */
export const demoActions: Actions = {
  async sendMessage(): Promise<ActionResult> {
    return { ok: true };
  },
  async setTicket(): Promise<ActionResult> {
    return { ok: true };
  },
  async waitForApproval() {
    return null;
  },
  async decideApproval(_sessionId: string, approvalId: string, decision: unknown, answers?: unknown): Promise<ActionResult> {
    if (decision !== "allow" && decision !== "deny") return { ok: false, status: 400, code: REASON.BAD_DECISION };
    decisions.set(approvalId, { decision, answers: answers as Record<string, string> | undefined, at: Date.now() });
    onChange();
    return { ok: true };
  },
  async setNotify(): Promise<ActionResult> {
    return { ok: true };
  },
  async deleteSession(): Promise<ActionResult> {
    return { ok: true, deleted: { action: "SIGTERM", tab: "closed" } };
  },
  async markReviewed(sessionId: string): Promise<ActionResult> {
    reviewed.set(sessionId, Date.now());
    onChange();
    return { ok: true };
  },
};
