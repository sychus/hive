import { useState } from "react";
import type { ApprovalRequest, QuestionAnswers, QuestionItem } from "@hive/contracts";
import { decideApproval } from "../lib/actions";
import { ago } from "../lib/format";
import { reasonText } from "../lib/reasons";

type Picks = Record<string, string[]>;

/** True when every question has a pick (at least one for multi-select). Same rule the server enforces. */
export function complete(questions: QuestionItem[], picks: Picks): boolean {
  return questions.every((q) => (picks[q.question]?.length ?? 0) > 0);
}

/** The body the server expects: a label per question, or the labels for multi-select. */
export function toAnswers(questions: QuestionItem[], picks: Picks): QuestionAnswers {
  return Object.fromEntries(questions.map((q) => [q.question, q.multiSelect ? (picks[q.question] ?? []) : (picks[q.question]?.[0] ?? "")]));
}

/**
 * Answers an AskUserQuestion from the panel. The terminal shows the same questions at the same
 * time; whichever is answered first wins, exactly like a permission request.
 */
export function QuestionCard({ sessionId, request, now }: { sessionId: string; request: ApprovalRequest; now: number }) {
  const questions = request.questions ?? [];
  const [picks, setPicks] = useState<Picks>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const toggle = (q: QuestionItem, label: string) =>
    setPicks((prev) => {
      const current = prev[q.question] ?? [];
      if (!q.multiSelect) return { ...prev, [q.question]: [label] };
      return { ...prev, [q.question]: current.includes(label) ? current.filter((l) => l !== label) : [...current, label] };
    });

  const submit = async () => {
    setBusy(true);
    setError(null);
    const res = await decideApproval(sessionId, request.id, "allow", toAnswers(questions, picks));
    if (!res.ok) {
      setError(reasonText(res.code));
      setBusy(false);
    }
    // On success the card disappears with the next snapshot.
  };

  const ready = complete(questions, picks);

  return (
    <section
      aria-label={questions.length === 1 ? "Question from Claude" : `${questions.length} questions from Claude`}
      className="flex flex-col gap-4 rounded-2xl border border-amber-400/40 bg-gradient-to-b from-amber-400/10 to-amber-400/3 px-5 py-4.5"
    >
      <div className="flex items-center gap-2.5">
        <span className="size-[9px] animate-ring-attention rounded-full bg-amber-300" />
        <span className="text-xs font-semibold tracking-wider text-amber-300">WAITING FOR YOUR ANSWER</span>
        <span className="ml-auto font-mono text-[11px] text-amber-200/60">{ago(request.at, now)}</span>
      </div>

      {questions.map((q, qi) => (
        <fieldset key={q.question} className="flex flex-col gap-2" disabled={busy}>
          <legend className="mb-2 flex flex-wrap items-baseline gap-2">
            {q.header ? (
              <span className="rounded-md border border-sky-300/30 bg-sky-300/10 px-1.5 py-0.5 font-mono text-[11px] text-sky-200">{q.header}</span>
            ) : null}
            <span className="text-[16px] font-semibold tracking-tight">{q.question}</span>
            {q.multiSelect ? <span className="text-[11px] text-zinc-400">Pick one or more</span> : null}
          </legend>
          <div role={q.multiSelect ? "group" : "radiogroup"} className="flex flex-col gap-1.5">
            {q.options.map((o) => {
              const picked = picks[q.question]?.includes(o.label) ?? false;
              return (
                <label
                  key={o.label}
                  className={`flex cursor-pointer items-start gap-3 rounded-[10px] border px-3 py-2.5 transition-colors ${
                    picked ? "border-sky-300/60 bg-sky-300/12" : "border-white/8 bg-zinc-950 hover:border-white/20"
                  }`}
                >
                  <input
                    type={q.multiSelect ? "checkbox" : "radio"}
                    name={`q-${request.id}-${qi}`}
                    checked={picked}
                    onChange={() => toggle(q, o.label)}
                    className="mt-0.5 accent-sky-300"
                  />
                  <span className="flex flex-col gap-0.5">
                    <span className="text-[13px] font-medium text-zinc-100">{o.label}</span>
                    {o.description ? <span className="text-[12px] text-zinc-400">{o.description}</span> : null}
                  </span>
                </label>
              );
            })}
          </div>
        </fieldset>
      ))}

      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={() => void submit()}
          disabled={!ready || busy}
          className="min-h-10 rounded-[10px] bg-zinc-100 px-4 text-[13px] font-semibold text-zinc-950 hover:bg-white disabled:opacity-50"
        >
          {busy ? "Sending…" : questions.length === 1 ? "Send answer" : "Send answers"}
        </button>
        <span className="text-[11px] text-zinc-500">The terminal shows the same question; whichever is answered first wins.</span>
      </div>
      {error ? <div className="text-[12px] text-red-300">{error}</div> : null}
    </section>
  );
}
