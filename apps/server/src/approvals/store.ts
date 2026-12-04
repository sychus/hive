import { randomUUID } from "node:crypto";
import type { ApprovalRequest, Decision } from "@hive/contracts";
import { isObject, str } from "../shared/json.ts";
import { parseQuestions, validateAnswers } from "./questions.ts";

const DETAIL_CAP = 8000;

/** What the hook gets back: the click, plus the answers when it was a question card. */
export interface Verdict {
  decision: Decision;
  answers?: Record<string, string>;
}

interface Pending {
  request: ApprovalRequest;
  sessionId: string;
  agentId: string | null;
  settle: (verdict: Verdict | null) => void;
}

/** The one line a human reads first: the command, the file, or the tool name. */
export function headlineFor(toolName: string, input: unknown): string {
  const questions = parseQuestions(toolName, input);
  if (questions) return questions[0]!.question;
  if (isObject(input)) {
    const command = str(input.command);
    if (command) return command;
    const file = str(input.file_path) ?? str(input.notebook_path) ?? str(input.path);
    if (file) return `${toolName} ${file}`;
    const url = str(input.url);
    if (url) return `${toolName} ${url}`;
  }
  return toolName;
}

export function detailFor(input: unknown): string {
  const text = JSON.stringify(input ?? {}, null, 2);
  return text.length > DETAIL_CAP ? `${text.slice(0, DETAIL_CAP)}\n… (truncated)` : text;
}

export type DecideResult = "ok" | "gone" | "bad_answers";

/**
 * Permission requests waiting for a click. In memory only: a restart drops them, and the
 * hook then exits without a decision, so the prompt is simply answered in the terminal.
 */
/**
 * The hook gives up on its own at ~580 s (its deadline) and the server at timeoutMs (590 s).
 * A hook that goes away well before that was killed by Claude Code because the prompt was
 * answered in the terminal; one that goes away near the limit just gave up, and the prompt is
 * still open. This margin tells the two apart.
 */
const GAVE_UP_MARGIN_MS = 30_000;

/** Called when Hive KNOWS a prompt is no longer open: clicked here, or answered in the terminal. */
export type OnResolved = (sessionId: string, agentId: string | null, at: string) => void;

export class ApprovalStore {
  private pending = new Map<string, Pending>();

  constructor(
    private readonly onChange: () => void = () => {},
    private readonly onResolved: OnResolved = () => {},
  ) {}

  /**
   * Registers a request and resolves with the human's decision, or null when it times out
   * or the hook goes away (the terminal answered first). Never resolves to a decision by itself.
   */
  wait(sessionId: string, toolName: string, input: unknown, timeoutMs: number, signal?: AbortSignal, agentId: string | null = null): Promise<Verdict | null> {
    const id = randomUUID();
    const startedAt = Date.now();
    return new Promise((resolve) => {
      let done = false;
      const finish = (verdict: Verdict | null) => {
        if (done) return;
        done = true;
        // A click resolves the prompt; so does the hook dying early (the terminal answered).
        const hookGone = verdict === null && signal?.aborted === true && Date.now() - startedAt < timeoutMs - GAVE_UP_MARGIN_MS;
        if (verdict || hookGone) this.onResolved(sessionId, agentId, new Date().toISOString());
        clearTimeout(timer);
        signal?.removeEventListener("abort", onAbort);
        this.pending.delete(id);
        this.onChange();
        resolve(verdict);
      };
      const onAbort = () => finish(null);
      const timer = setTimeout(() => finish(null), timeoutMs);
      if (signal?.aborted) return finish(null);
      signal?.addEventListener("abort", onAbort);

      this.pending.set(id, {
        sessionId,
        agentId,
        settle: finish,
        request: {
          id,
          toolName,
          headline: headlineFor(toolName, input),
          detail: detailFor(input),
          questions: parseQuestions(toolName, input),
          at: new Date().toISOString(),
        },
      });
      this.onChange();
    });
  }

  /**
   * Applies a click. Only for that exact request id AND session: anything else is "gone".
   * Allowing a question card needs a valid answer to every question; denying needs none.
   */
  decide(sessionId: string, id: string, decision: Decision, rawAnswers?: unknown): DecideResult {
    const p = this.pending.get(id);
    if (!p || p.sessionId !== sessionId) return "gone";
    const questions = p.request.questions;
    if (questions && decision === "allow") {
      const answers = validateAnswers(questions, rawAnswers);
      if (!answers) return "bad_answers";
      p.settle({ decision, answers });
      return "ok";
    }
    p.settle({ decision });
    return "ok";
  }

  forSession(sessionId: string): ApprovalRequest[] {
    return [...this.pending.values()].filter((p) => p.sessionId === sessionId).map((p) => p.request);
  }

  count(): number {
    return this.pending.size;
  }
}
