import { useState } from "react";
import type { ApprovalRequest } from "@hive/contracts";
import { cn } from "../lib/cn";
import { decideApproval } from "../lib/actions";
import { ago } from "../lib/format";
import { reasonText } from "../lib/reasons";

/**
 * Approve or deny one permission request. Shows exactly what is being approved (the full
 * tool input, as plain text) because the person clicking may not be looking at the terminal.
 */
export function ApprovalCard({ sessionId, request, now }: { sessionId: string; request: ApprovalRequest; now: number }) {
  const [busy, setBusy] = useState<"allow" | "deny" | null>(null);
  const [error, setError] = useState<string | null>(null);

  const decide = async (decision: "allow" | "deny") => {
    setBusy(decision);
    setError(null);
    const res = await decideApproval(sessionId, request.id, decision);
    if (!res.ok) {
      setError(reasonText(res.code));
      setBusy(null);
    }
    // On success the card disappears with the next snapshot.
  };

  // Red is for permissions. A plan is something to read and answer: yellow.
  const tone =
    request.toolName === "ExitPlanMode"
      ? { box: "flex flex-col gap-3 rounded-2xl border border-amber-400/40 bg-gradient-to-b from-amber-400/10 to-amber-400/3 px-5 py-4.5", dot: "size-[9px] animate-ring-attention rounded-full bg-attention", tag: "text-xs font-semibold tracking-wider text-attention", time: "ml-auto font-mono text-[11px] text-amber-200/60", body: "text-amber-200" }
      : { box: "flex flex-col gap-3 rounded-2xl border border-red-400/40 bg-gradient-to-b from-red-400/10 to-red-400/3 px-5 py-4.5", dot: "size-[9px] animate-ring-critical rounded-full bg-critical", tag: "text-xs font-semibold tracking-wider text-critical", time: "ml-auto font-mono text-[11px] text-red-200/60", body: "text-red-200" };
  return (
    <section
      aria-label={`Permission request: ${request.toolName}`}
      className={tone.box}
    >
      <div className="flex items-center gap-2.5">
        <span className={tone.dot} />
        <span className={tone.tag}>NEEDS YOUR APPROVAL</span>
        <span className={tone.time}>{ago(request.at, now)}</span>
      </div>
      <div className="text-[17px] font-semibold tracking-tight">Wants to use {request.toolName}</div>
      <pre className={cn("max-h-48 overflow-auto rounded-[10px] border border-white/8 bg-zinc-950 px-3 py-2.5 font-mono text-[13px] whitespace-pre-wrap", tone.body)}>
        {request.headline}
      </pre>
      <details className="text-xs text-zinc-400">
        <summary className="cursor-pointer select-none hover:text-zinc-200">Full request</summary>
        <pre className="mt-2 max-h-64 overflow-auto rounded-lg border border-white/6 bg-zinc-950 p-3 font-mono text-[12px] whitespace-pre-wrap text-zinc-300">
          {request.detail}
        </pre>
      </details>
      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={() => void decide("allow")}
          disabled={busy !== null}
          className="min-h-10 rounded-[10px] bg-zinc-100 px-4 text-[13px] font-semibold text-zinc-950 hover:bg-white disabled:opacity-50"
        >
          {busy === "allow" ? "Approving…" : "Approve"}
        </button>
        <button
          type="button"
          onClick={() => void decide("deny")}
          disabled={busy !== null}
          className="min-h-10 rounded-[10px] border border-red-400/40 px-4 text-[13px] font-medium text-red-200 hover:bg-red-400/10 disabled:opacity-50"
        >
          {busy === "deny" ? "Denying…" : "Deny"}
        </button>
        <span className="text-[11px] text-zinc-500">The terminal shows the same prompt; whoever answers first wins.</span>
      </div>
      {error ? <div className="text-[12px] text-red-300">{error}</div> : null}
    </section>
  );
}
