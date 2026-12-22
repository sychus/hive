import { useEffect, useRef, useState } from "react";
import type { SessionView, ThreadMessage } from "@hive/contracts";
import { markReviewed } from "../lib/actions";
import { reasonText } from "../lib/reasons";
import { cn } from "../lib/cn";
import { ago, clock, since } from "../lib/format";
import { projectLabel } from "../lib/project";
import { ACTIVITY_STYLE } from "../lib/status";
import { ApprovalCard } from "./ApprovalCard";
import { QuestionCard } from "./QuestionCard";
import { TicketKey } from "./TicketRow";
import { Composer } from "./Composer";

const ATTENTION_COPY = {
  permission: { tag: "NEEDS YOUR APPROVAL", title: "Asking for permission to continue" },
  input: { tag: "WAITING FOR YOUR ANSWER", title: "It asked you a question" },
  finished: { tag: "FINISHED · REVIEW THE RESULT", title: "Finished its turn" },
} as const;

function Message({ m }: { m: ThreadMessage }) {
  if (m.role === "user") {
    return (
      <div className="flex max-w-[78%] flex-col items-end gap-1 self-end">
        <div className="rounded-[14px_14px_4px_14px] bg-zinc-800 px-3.5 py-2.5 text-sm leading-relaxed whitespace-pre-wrap">{m.text}</div>
        <div className="font-mono text-[11px] text-zinc-500">You · {clock(m.at)}</div>
      </div>
    );
  }
  if (m.role === "activity") {
    return (
      <div className="ml-9 flex items-center gap-2 text-xs text-zinc-400">
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
          <path d="M14.7 6.3a4 4 0 0 0-5.4 5.4L3 18l3 3 6.3-6.3a4 4 0 0 0 5.4-5.4l-2.6 2.6-2.4-.6-.6-2.4z" />
        </svg>
        <span className="truncate">{toolsText(m)}</span>
      </div>
    );
  }
  return (
    <div className="flex max-w-[88%] gap-2.5">
      <div className="flex size-[26px] flex-none items-center justify-center rounded-lg border border-violet-500/35 bg-violet-500/18 text-xs font-bold text-violet-300">C</div>
      <div className="flex min-w-0 flex-col gap-1">
        <div className="text-sm leading-relaxed whitespace-pre-wrap text-zinc-200">{m.text}</div>
        <div className="font-mono text-[11px] text-zinc-500">Claude · {clock(m.at)}</div>
      </div>
    </div>
  );
}

function workingLabel(s: SessionView): string {
  const running = s.agents.filter((a) => a.state === "running");
  if (running.length === 0) return "Working";
  const names = running.slice(0, 2).map((a) => a.description).join(" · ");
  const more = running.length > 2 ? ` and ${running.length - 2} more` : "";
  return `Working with ${running.length} ${running.length === 1 ? "agent" : "agents"}: ${names}${more}`;
}

function toolsText(m: ThreadMessage): string {
  const list = m.tools.map((t) => (t.count > 1 ? `${t.name} ×${t.count}` : t.name)).join(", ");
  if (m.live) return `Using ${list}`;
  const total = m.tools.reduce((n, t) => n + t.count, 0);
  return `Used ${total} ${total === 1 ? "tool" : "tools"}: ${list}`;
}

/** Red for a risky go-ahead, yellow for a reply, green when it only finished. "Reviewed" dismisses all. */
function FinishedBanner({ s, now }: { s: SessionView; now: number }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const review = async () => {
    setBusy(true);
    const res = await markReviewed(s.sessionId);
    setBusy(false);
    setError(res.ok ? null : reasonText(res.code));
  };
  const asks = s.activity === "needs_reply";
  const tone = s.activity === "needs_confirmation"
    ? { box: "border-red-400/25 bg-red-400/6", dot: "bg-critical", text: "text-red-200", button: "border-red-400/30 text-red-200 hover:bg-red-400/10" }
    : asks
    ? { box: "border-amber-400/25 bg-amber-400/6", dot: "bg-attention", text: "text-amber-200", button: "border-amber-400/30 text-amber-200 hover:bg-amber-400/10" }
    : { box: "border-emerald-400/25 bg-emerald-400/6", dot: "bg-done", text: "text-emerald-200", button: "border-emerald-400/30 text-emerald-200 hover:bg-emerald-400/10" };
  return (
    <section aria-label="Finished turn" className={cn("flex flex-wrap items-center gap-3 rounded-2xl border px-4 py-3", tone.box)}>
      <span className={cn("size-2 rounded-full", tone.dot)} />
      <div className={cn("flex-[1_1_220px] text-[13px]", tone.text)}>
        {s.activity === "needs_confirmation" ? "Waiting for your confirmation since" : asks ? "Waiting for your reply since" : "Finished its turn"} {s.attention ? ago(s.attention.at, now) : ""}.
        {error ? <span className="ml-2 text-red-300">{error}</span> : null}
      </div>
      <button
        type="button"
        onClick={() => void review()}
        disabled={busy}
        className={cn("min-h-9 rounded-[10px] border px-3.5 text-[13px] font-medium disabled:opacity-50", tone.button)}
      >
        {busy ? "Marking…" : "Mark as reviewed"}
      </button>
    </section>
  );
}

export function SessionDetail({ s, now }: { s: SessionView; now: number }) {
  const style = ACTIVITY_STYLE[s.activity];
  const bottom = useRef<HTMLDivElement>(null);
  const lastId = s.thread.at(-1)?.id;

  useEffect(() => {
    bottom.current?.scrollIntoView({ block: "end" });
  }, [s.sessionId, lastId]);

  const attention = s.attention ? ATTENTION_COPY[s.attention.kind] : null;

  return (
    <main className="flex min-w-0 flex-1 flex-col">
      <div className="flex flex-wrap items-center gap-3 border-b border-line px-7 py-4">
        <div className="flex min-w-0 flex-col gap-1">
          <div className="flex items-center gap-2.5">
            <h1 className="text-[22px] font-semibold tracking-tight">{s.name}</h1>
            {s.ticket ? <TicketKey ticket={s.ticket} className="rounded-md bg-sky-400/12 px-2 py-0.5 text-[13px] text-sky-300" /> : null}
            <span className={cn("rounded-full px-2.5 py-0.5 text-xs font-medium", style.chip)}>{style.label}</span>
          </div>
          <div className="truncate font-mono text-xs text-zinc-400">
            {projectLabel(s)}
            {s.model ? ` · ${s.model}` : ""}
            {s.online ? ` · up ${since(s.startedAt, now)}` : " · closed"}
          </div>
        </div>
        <div className="flex-1" />
        {s.remote ? (
          <span className="rounded-lg border border-sky-400/20 bg-sky-400/8 px-2.5 py-1.5 text-xs text-sky-300">
            Also driven through Remote Control
          </span>
        ) : null}
      </div>

      <div className="flex-1 overflow-y-auto">
        <div className="flex w-full max-w-[860px] flex-col gap-4 px-7 py-6">
          {s.thread.length === 0 ? <p className="text-sm text-zinc-500">No messages yet.</p> : null}
          {s.thread.map((m) => (
            <Message key={m.id} m={m} />
          ))}

          {s.activity === "working" ? (
            <div className="ml-9 flex items-center gap-2.5 text-[13px] text-sky-300">
              <span className="inline-flex gap-[3px]">
                <span className="size-[5px] animate-blink rounded-full bg-working" />
                <span className="size-[5px] animate-blink rounded-full bg-working [animation-delay:.2s]" />
                <span className="size-[5px] animate-blink rounded-full bg-working [animation-delay:.4s]" />
              </span>
              {workingLabel(s)}
            </div>
          ) : null}

          {!s.online ? (
            <section className="flex flex-wrap items-center gap-3.5 rounded-2xl border border-dashed border-white/18 bg-panel p-5">
              <div className="flex-[1_1_260px]">
                <div className="text-[15px] font-semibold">This session isn't running</div>
                <div className="mt-1 text-[13px] text-zinc-400">Its conversation is still saved. Resuming it from here is on the roadmap.</div>
              </div>
            </section>
          ) : null}

          {s.approvals.map((a) =>
            a.questions ? (
              <QuestionCard key={a.id} sessionId={s.sessionId} request={a} now={now} />
            ) : (
              <ApprovalCard key={a.id} sessionId={s.sessionId} request={a} now={now} />
            ),
          )}

          {s.approvals.length === 0 && s.attention && attention && s.attention.kind !== "finished" ? (
            <section aria-label="Pending decision" className={cn("mt-1 flex flex-col gap-3 rounded-2xl border bg-gradient-to-b px-5 py-4.5", s.attention.kind === "permission" ? "border-red-400/40 from-red-400/10 to-red-400/3" : "border-amber-400/40 from-amber-400/10 to-amber-400/3")}>
              <div className="flex items-center gap-2.5">
                <span className={cn("size-[9px] rounded-full", s.attention.kind === "permission" ? "animate-ring-critical bg-critical" : "animate-ring-attention bg-attention")} />
                <span className={cn("text-xs font-semibold tracking-wider", s.attention.kind === "permission" ? "text-critical" : "text-attention")}>{attention.tag}</span>
                <span className="ml-auto font-mono text-[11px] text-zinc-400">{ago(s.attention.at, now)}</span>
              </div>
              <div className="text-[17px] font-semibold tracking-tight">{attention.title}</div>
              {s.attention.message ? (
                <div className="rounded-[10px] border border-white/8 bg-zinc-950 px-3 py-2.5 font-mono text-[13px] text-zinc-200">{s.attention.message}</div>
              ) : null}
              <div className="text-[13px] leading-relaxed text-zinc-300">
                {s.attention.kind === "permission"
                  ? "This request started before Hive could catch it (Hive or its hooks weren't running yet), so answer it in the session's terminal."
                  : "Answer it in the session's terminal. Answering questions from Hive is on the roadmap."}
              </div>
            </section>
          ) : null}
          {s.activity === "finished" || s.activity === "needs_reply" || s.activity === "needs_confirmation" ? <FinishedBanner s={s} now={now} /> : null}
          <div ref={bottom} />
        </div>
      </div>

      <Composer key={s.sessionId} s={s} />
    </main>
  );
}
