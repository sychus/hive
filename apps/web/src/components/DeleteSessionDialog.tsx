import { useEffect, useRef, useState } from "react";
import type { SessionView } from "@hive/contracts";
import { deleteSession } from "../lib/actions";
import { reasonText } from "../lib/reasons";
import { runningAgents } from "../lib/status";

/**
 * GitHub-style danger dialog: you type the session's name to enable the button.
 * A native <dialog> (never window.confirm), so it stays accessible and scriptable.
 */
export function DeleteSessionDialog({ session, onClose }: { session: SessionView; onClose: (deleted: string | null) => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const [typed, setTyped] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    ref.current?.showModal();
    // showModal() focuses the first focusable element (the close button); the name box goes first.
    input.current?.focus();
  }, []);

  const matches = typed === session.name;
  const warnings = [
    session.activity === "working" ? "It is working right now; the current step is cut off." : null,
    runningAgents(session) > 0 ? `${runningAgents(session)} subagent(s) are running and stop with it.` : null,
    session.approvals.length > 0 ? session.approvals.some((a) => a.questions) ? "It has a question waiting for your answer." : "It has a permission request waiting for you." : null,
    session.remote ? "Remote Control is on; that connection ends too." : null,
  ].filter((w): w is string => w !== null);

  const submit = async () => {
    if (!matches || busy) return;
    setBusy(true);
    setError(null);
    const res = await deleteSession(session.sessionId, typed);
    setBusy(false);
    if (!res.ok) return setError(reasonText(res.code));
    const d = res.deleted;
    const how =
      d?.action === "hidden"
        ? "was already closed and is now hidden"
        : d?.tab === "closed"
          ? "was stopped and its iTerm2 tab closed"
          : d?.tab === "kept"
            ? "was stopped; its tab stays open because something else runs there"
            : "was stopped";
    onClose(`${session.name} ${how}.`);
  };

  return (
    <dialog
      ref={ref}
      onClose={() => onClose(null)}
      aria-labelledby="delete-title"
      className="m-auto w-[min(520px,calc(100vw-32px))] rounded-2xl border border-white/10 bg-zinc-900 p-0 text-zinc-50 backdrop:bg-black/70"
    >
      <form
        method="dialog"
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
        className="flex flex-col"
      >
        <div className="flex items-center justify-between border-b border-white/8 px-5 py-4">
          <h2 id="delete-title" className="text-[15px] font-semibold">
            Delete session <span className="font-mono">{session.name}</span>
          </h2>
          <button type="button" onClick={() => ref.current?.close()} aria-label="Close" className="rounded-md px-2 text-zinc-400 hover:text-zinc-100">
            ✕
          </button>
        </div>

        <div className="flex flex-col gap-3 px-5 py-4 text-[13px] leading-relaxed text-zinc-300">
          <p>
            This stops the Claude Code process (pid {session.pid}) and closes its iTerm2 tab, and the session disappears from
            Hive.
          </p>
          <p className="text-zinc-400">
            The conversation stays on disk. You can bring it back with{" "}
            <code className="rounded bg-zinc-950 px-1.5 py-0.5 font-mono text-[12px] text-zinc-200">claude --resume {session.sessionId}</code>
          </p>
          {warnings.length > 0 ? (
            <ul className="flex flex-col gap-1 rounded-lg border border-amber-400/25 bg-amber-400/6 px-3 py-2 text-amber-200">
              {warnings.map((w) => (
                <li key={w}>{w}</li>
              ))}
            </ul>
          ) : null}
          <label htmlFor="confirm-name" className="mt-1 text-zinc-300">
            To confirm, type <b className="font-mono text-zinc-50">{session.name}</b> in the box below
          </label>
          <input
            id="confirm-name"
            ref={input}
            autoComplete="off"
            spellCheck={false}
            value={typed}
            onChange={(e) => setTyped(e.target.value)}
            className="min-h-10 rounded-lg border border-white/12 bg-zinc-950 px-3 font-mono text-sm text-zinc-50 focus:outline-2 focus:outline-offset-1 focus:outline-red-500"
          />
          {error ? <p className="text-red-300">{error}</p> : null}
        </div>

        <div className="border-t border-white/8 px-5 py-4">
          <button
            type="submit"
            disabled={!matches || busy}
            className="flex min-h-10 w-full items-center justify-center gap-2 rounded-lg bg-red-600 text-[13px] font-semibold text-white hover:bg-red-500 disabled:cursor-not-allowed disabled:bg-red-600/30 disabled:text-white/50"
          >
            <TrashIcon />
            {busy ? "Deleting…" : "Delete this session"}
          </button>
        </div>
      </form>
    </dialog>
  );
}

export function TrashIcon({ size = 15 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M3 6h18M8 6V4h8v2M19 6l-1 14H6L5 6M10 11v6M14 11v6" />
    </svg>
  );
}
