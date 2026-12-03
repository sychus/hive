import { REASON, type Decision, type ReasonCode } from "@hive/contracts";
import type { ApprovalStore } from "../approvals/store.ts";
import { config } from "../config.ts";
import type { DialogState } from "../events/attention.ts";
import { run } from "../shared/exec.ts";
import { readSessions } from "../sessions/registry.ts";
import type { TerminalAdapter } from "./iterm.ts";
import { parseProcessFacts, preflightSend } from "./preflight.ts";
import { sanitizeMessage } from "./sanitize.ts";
import { AckStore, audit } from "./store.ts";

export type ActionResult = { ok: true } | { ok: false; status: 400 | 404 | 409 | 502; code: ReasonCode };

export interface ActionDeps {
  adapter: TerminalAdapter;
  acks: AckStore;
  approvals: ApprovalStore;
  /** Re-reads events.jsonl and the transcript now: never the cached snapshot. */
  freshDialog: (sessionId: string) => Promise<DialogState>;
  /** Asks the snapshot loop to rebuild now, so the UI sees the effect quickly. */
  refresh: () => void;
}

export class ActionService {
  constructor(private readonly deps: ActionDeps) {}

  async sendMessage(sessionId: string, rawText: unknown): Promise<ActionResult> {
    const clean = sanitizeMessage(rawText);
    if (!clean.ok) return { ok: false, status: 400, code: clean.code };

    const sessions = await readSessions(config.paths.sessionsDir);
    const session = sessions.find((s) => s.sessionId === sessionId);
    const proc = session
      ? parseProcessFacts(await run("ps", ["-o", "tty=,stat=", "-p", String(session.pid)], { LC_ALL: "C" }))
      : null;
    const check = preflightSend(session, proc, await this.deps.freshDialog(sessionId));
    if (!check.ok) {
      await audit(config.paths.auditFile, { action: "message", sessionId, result: "refused", detail: check.code });
      return { ok: false, status: session ? 409 : 404, code: check.code };
    }

    const sent = await this.deps.adapter.send(check.tty, clean.text);
    await audit(config.paths.auditFile, {
      action: "message",
      sessionId,
      result: sent.ok ? "sent" : "failed",
      detail: sent.ok ? `${clean.text.length} chars` : sent.code,
    });
    this.deps.refresh();
    return sent.ok ? { ok: true } : { ok: false, status: 502, code: sent.code };
  }

  /** Called by the PermissionRequest hook; resolves when the human decides, or with null. */
  async waitForApproval(sessionId: string, toolName: string, input: unknown, signal: AbortSignal): Promise<Decision | null> {
    const decision = await this.deps.approvals.wait(sessionId, toolName, input, config.approvalWaitMs, signal);
    await audit(config.paths.auditFile, {
      action: "approval",
      sessionId,
      // A dropped hook connection means the terminal answered OR something cut the wait:
      // Hive can't tell which, so it says only what it knows.
      result: decision ?? (signal.aborted ? "abandoned" : "timed_out"),
      detail: toolName,
    });
    return decision;
  }

  /** Called by the UI. Only an exact, still-pending request id for that session can be decided. */
  async decideApproval(sessionId: string, approvalId: string, decision: unknown): Promise<ActionResult> {
    if (decision !== "allow" && decision !== "deny") return { ok: false, status: 400, code: REASON.BAD_DECISION };
    const result = this.deps.approvals.decide(sessionId, approvalId, decision);
    if (result !== "ok") return { ok: false, status: 409, code: REASON.APPROVAL_GONE };
    await audit(config.paths.auditFile, { action: "approval_click", sessionId, result: decision, detail: approvalId });
    return { ok: true };
  }

  async markReviewed(sessionId: string): Promise<ActionResult> {
    const sessions = await readSessions(config.paths.sessionsDir);
    if (!sessions.some((s) => s.sessionId === sessionId)) {
      return { ok: false, status: 404, code: REASON.SESSION_NOT_FOUND };
    }
    await this.deps.acks.ack(sessionId, new Date().toISOString());
    await audit(config.paths.auditFile, { action: "mark_reviewed", sessionId, result: "ok" });
    this.deps.refresh();
    return { ok: true };
  }
}
