import type { QuestionItem } from "@hive/contracts";
import { isObject, str } from "../shared/json.ts";

export const ASK_TOOL = "AskUserQuestion";

/**
 * The questions of an AskUserQuestion tool input, or null when it isn't one (or is malformed:
 * then the card falls back to plain Approve/Deny and the terminal stays the way to answer).
 */
export function parseQuestions(toolName: string, input: unknown): QuestionItem[] | null {
  if (toolName !== ASK_TOOL || !isObject(input) || !Array.isArray(input.questions)) return null;
  const items: QuestionItem[] = [];
  for (const raw of input.questions) {
    if (!isObject(raw)) return null;
    const question = str(raw.question);
    if (!question || !Array.isArray(raw.options)) return null;
    const options = raw.options.map((o) => (isObject(o) && str(o.label) ? { label: str(o.label)!, description: str(o.description) } : null));
    if (options.length === 0 || options.some((o) => o === null)) return null;
    items.push({ question, header: str(raw.header), options: options as QuestionItem["options"], multiSelect: raw.multiSelect === true });
  }
  // Answers are keyed by question text, so two identical questions could not be told apart.
  if (items.length === 0 || new Set(items.map((q) => q.question)).size !== items.length) return null;
  return items;
}

/**
 * Turns what the UI sent into the `answers` map Claude Code expects (measured on 2.1.336):
 * question text → chosen label; a multi-select question → its labels joined with ", ".
 * Returns null unless EVERY question has a valid answer and nothing else is in there, so a
 * stale or forged click can never answer something Claude didn't ask.
 */
export function validateAnswers(questions: QuestionItem[], raw: unknown): Record<string, string> | null {
  if (!isObject(raw) || Object.keys(raw).length !== questions.length) return null;
  const answers: Record<string, string> = {};
  for (const q of questions) {
    const value = raw[q.question];
    const labels = new Set(q.options.map((o) => o.label));
    if (q.multiSelect) {
      if (!Array.isArray(value) || value.length === 0) return null;
      const picked = value.filter((v): v is string => typeof v === "string" && labels.has(v));
      if (picked.length !== value.length || new Set(picked).size !== picked.length) return null;
      // Keep Claude's option order, whatever order the clicks came in.
      answers[q.question] = q.options.map((o) => o.label).filter((l) => picked.includes(l)).join(", ");
    } else {
      if (typeof value !== "string" || !labels.has(value)) return null;
      answers[q.question] = value;
    }
  }
  return answers;
}
