import { REASON, TAB_RESULT, type DeleteOutcome, type ReasonCode, type TabResult } from "@hive/contracts";
import type { ApprovalStore, Verdict } from "../approvals/store.ts";
import { config } from "../config.ts";
import type { DialogState } from "../events/attention.ts";
import { run } from "../shared/exec.ts";
import { readSessions } from "../sessions/registry.ts";
import type { TerminalAdapter } from "./iterm.ts";
import { onlyShellsInForeground, parsePsProcess, planDelete } from "./delete.ts";
import { parseProcessFacts, preflightSend } from "./preflight.ts";
import { decodeAttachments, pruneUploads, saveAttachments, withAttachmentPaths } from "./attachments.ts";
import { sanitizeMessage } from "./sanitize.ts";
import { AckStore, HiddenStore, TicketStore, WatchStore, audit } from "./store.ts";
import { isTicketKey } from "../tickets/tickets.ts";

export type ActionResult = { ok: true; deleted?: DeleteOutcome } | { ok: false; status: 400 | 404 | 409 | 502; code: ReasonCode };

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const alive = (pid: number) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};
async function waitForExit(pid: number, ms: number): Promise<boolean> {
  for (let t = 0; t < ms; t += 200) {
    if (!alive(pid)) return true;
    await sleep(200);
  }
  return !alive(pid);
}

export interface ActionDeps {
  adapter: TerminalAdapter;
  acks: AckStore;
  hidden: HiddenStore;
  watched: WatchStore;
  tickets: TicketStore;
  approvals: ApprovalStore;
  /** Re-reads events.jsonl and the transcript now: never the cached snapshot. */
  freshDialog: (sessionId: string) => Promise<DialogState>;
  /** Asks the snapshot loop to rebuild now, so the UI sees the effect quickly. */
  refresh: () => void;
}

export class ActionService {
  constructor(private readonly deps: ActionDeps) {}

  async sendMessage(sessionId: string, rawText: unknown, rawAttachments?: unknown): Promise<ActionResult> {
    const decoded = decodeAttachments(rawAttachments);
    if (!decoded.ok) return { ok: false, status: 400, code: decoded.code };
    // Files alone are a valid message: the text then defaults to "look at the attached files".
    const onlyFiles = decoded.files.length > 0 && (rawText === undefined || (typeof rawText === "string" && rawText.trim() === ""));
    const clean = onlyFiles ? ({ ok: true, text: "" } as const) : sanitizeMessage(rawText);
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

    // Files hit the disk only after the send is allowed, so a refused message leaves nothing behind.
    let saved: Awaited<ReturnType<typeof saveAttachments>> | null = null;
    if (decoded.files.length > 0) {
      try {
        await pruneUploads(config.paths.uploadsDir);
        saved = await saveAttachments(config.paths.uploadsDir, sessionId, decoded.files);
      } catch {
        await audit(config.paths.auditFile, { action: "message", sessionId, result: "failed", detail: REASON.ATTACHMENT_SAVE_FAILED });
        return { ok: false, status: 502, code: REASON.ATTACHMENT_SAVE_FAILED };
      }
    }

    const line = withAttachmentPaths(clean.text, saved?.paths ?? []);
    const sent = await this.deps.adapter.send(check.tty, line);
    if (!sent.ok) await saved?.remove();
    await audit(config.paths.auditFile, {
      action: "message",
      sessionId,
      result: sent.ok ? "sent" : "failed",
      // Names are never logged: only how many files went with it.
      detail: sent.ok ? `${clean.text.length} chars, ${decoded.files.length} files` : sent.code,
    });
    this.deps.refresh();
    return sent.ok ? { ok: true } : { ok: false, status: 502, code: sent.code };
  }

  /** Pins a ticket to a session by hand, or unpins it (null) to go back to the detected one. */
  async setTicket(sessionId: string, ticket: unknown): Promise<ActionResult> {
    const key = typeof ticket === "string" ? ticket.trim().toUpperCase() : ticket;
    if (key !== null && !isTicketKey(key)) return { ok: false, status: 400, code: REASON.BAD_TICKET };
    await this.deps.tickets.set(sessionId, key);
    await audit(config.paths.auditFile, { action: "ticket", sessionId, result: key ? "pinned" : "unpinned", detail: key ?? "" });
    this.deps.refresh();
    return { ok: true };
  }

  /** Called by the PermissionRequest hook; resolves when the human decides, or with null. */
  async waitForApproval(sessionId: string, toolName: string, input: unknown, signal: AbortSignal, agentId: string | null = null): Promise<Verdict | null> {
    const verdict = await this.deps.approvals.wait(sessionId, toolName, input, config.approvalWaitMs, signal, agentId);
    await audit(config.paths.auditFile, {
      action: "approval",
      sessionId,
      // A dropped hook connection means the terminal answered OR something cut the wait:
      // Hive can't tell which, so it says only what it knows. Answers are never logged.
      result: verdict ? (verdict.answers ? "answered" : verdict.decision) : signal.aborted ? "abandoned" : "timed_out",
      detail: toolName,
    });
    return verdict;
  }

  /** Called by the UI. Only an exact, still-pending request id for that session can be decided. */
  async decideApproval(sessionId: string, approvalId: string, decision: unknown, answers?: unknown): Promise<ActionResult> {
    if (decision !== "allow" && decision !== "deny") return { ok: false, status: 400, code: REASON.BAD_DECISION };
    const result = this.deps.approvals.decide(sessionId, approvalId, decision, answers);
    if (result === "bad_answers") return { ok: false, status: 400, code: REASON.BAD_ANSWERS };
    if (result !== "ok") return { ok: false, status: 409, code: REASON.APPROVAL_GONE };
    const answered = decision === "allow" && answers !== undefined;
    await audit(config.paths.auditFile, { action: "approval_click", sessionId, result: answered ? "answered" : decision, detail: approvalId });
    return { ok: true };
  }

  /**
   * Stops a session's claude process and hides it. Every fact is re-read now, never taken
   * from the snapshot. The transcript stays on disk (resumable with `claude --resume`).
   */
  async deleteSession(sessionId: string, confirmName: unknown): Promise<ActionResult> {
    const session = (await readSessions(config.paths.sessionsDir)).find((s) => s.sessionId === sessionId);
    const ps = session ? await run("ps", ["-o", "comm=,tty=", "-p", String(session.pid)], { LC_ALL: "C" }) : null;
    const { processName, tty } = parsePsProcess(ps);
    const plan = planDelete(session, confirmName, processName);

    if (plan.kind === "refuse") {
      await audit(config.paths.auditFile, { action: "delete_session", sessionId, result: "refused", detail: plan.code });
      return { ok: false, status: plan.code === REASON.SESSION_NOT_FOUND ? 404 : plan.code === REASON.NAME_MISMATCH ? 400 : 409, code: plan.code };
    }
    if (!session) return { ok: false, status: 404, code: REASON.SESSION_NOT_FOUND };

    if (plan.kind === "hide") {
      await this.deps.hidden.hide(sessionId, session.pid);
      await audit(config.paths.auditFile, { action: "delete_session", sessionId, result: "hidden", detail: session.name });
      this.deps.refresh();
      return { ok: true, deleted: { action: "hidden", tab: TAB_RESULT.NONE } };
    }

    // The tty must be read BEFORE the kill: afterwards only the shell (if any) holds it.
    const ttyPath = tty && tty !== "??" ? `/dev/${tty}` : null;
    let signal: "SIGTERM" | "SIGKILL" = "SIGTERM";
    process.kill(plan.pid, "SIGTERM");
    if (!(await waitForExit(plan.pid, 5000))) {
      // Escalate only if it is still the same process (same pid AND start time).
      const again = (await readSessions(config.paths.sessionsDir)).find((s) => s.sessionId === sessionId);
      if (again?.online && again.pid === plan.pid) {
        signal = "SIGKILL";
        process.kill(plan.pid, "SIGKILL");
        await waitForExit(plan.pid, 2000);
      }
    }
    if (alive(plan.pid)) {
      await audit(config.paths.auditFile, { action: "delete_session", sessionId, result: "failed", detail: `${session.name} still running after ${signal}` });
      return { ok: false, status: 502, code: REASON.KILL_FAILED };
    }

    let tab: TabResult = TAB_RESULT.NONE;
    if (ttyPath) {
      const shellsOnly = onlyShellsInForeground(await run("ps", ["-t", ttyPath.slice(5), "-o", "stat=", "-o", "comm="], { LC_ALL: "C" }));
      if (shellsOnly === true) tab = (await this.deps.adapter.close(ttyPath)) === "closed" ? TAB_RESULT.CLOSED : TAB_RESULT.NONE;
      else if (shellsOnly === false) tab = TAB_RESULT.KEPT;
    }

    await this.deps.hidden.hide(sessionId, session.pid);
    await audit(config.paths.auditFile, {
      action: "delete_session",
      sessionId,
      result: signal,
      detail: `${session.name} pid=${plan.pid} tab=${tab}`,
    });
    this.deps.refresh();
    return { ok: true, deleted: { action: signal, tab } };
  }

  async setNotify(sessionId: string, enabled: unknown): Promise<ActionResult> {
    if (typeof enabled !== "boolean") return { ok: false, status: 400, code: REASON.BAD_DECISION };
    await this.deps.watched.set(sessionId, enabled);
    this.deps.refresh();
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
