import { REASON, type ReasonCode } from "@hive/contracts";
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
