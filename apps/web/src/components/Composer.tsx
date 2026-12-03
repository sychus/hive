import { useState } from "react";
import type { SessionView } from "@hive/contracts";
import { sendMessage } from "../lib/actions";
import { cn } from "../lib/cn";
import { reasonText } from "../lib/reasons";

const SEND_STATE = { IDLE: "idle", SENDING: "sending", SENT: "sent", ERROR: "error" } as const;
type SendState = (typeof SEND_STATE)[keyof typeof SEND_STATE];

/**
 * No optimistic copy in the thread: the transcript brings the message back in ~1.5 s,
 * so the composer only reports sending / sent / error.
 */
export function Composer({ s }: { s: SessionView }) {
  const [draft, setDraft] = useState("");
  const [state, setState] = useState<SendState>(SEND_STATE.IDLE);
  const [error, setError] = useState<string | null>(null);

  const blocked = s.messageBlocked ? reasonText(s.messageBlocked) : null;
  const disabled = Boolean(blocked) || state === SEND_STATE.SENDING;

  const submit = async () => {
    const text = draft.trim();
    if (!text || disabled) return;
    setState(SEND_STATE.SENDING);
    setError(null);
    const res = await sendMessage(s.sessionId, text);
    if (res.ok) {
      setDraft("");
      setState(SEND_STATE.SENT);
    } else {
      setError(reasonText(res.code));
      setState(SEND_STATE.ERROR);
    }
  };

  const hint = blocked
    ? blocked
    : state === SEND_STATE.SENDING
      ? "Sending…"
      : state === SEND_STATE.SENT
        ? "Sent. It will show up in the conversation in a moment."
        : state === SEND_STATE.ERROR
          ? error
          : s.activity === "working"
            ? "It's working: your message is queued and read after the current step."
            : "Typed into its iTerm2 tab as if you wrote it there. Enter to send.";

  return (
    <div className="w-full px-7 pb-6">
      <div className={cn("flex flex-col gap-2 rounded-2xl border bg-panel px-4 py-3", state === SEND_STATE.ERROR ? "border-red-400/40" : "border-white/10")}>
        <label htmlFor="composer" className="sr-only">Message for {s.name}</label>
        <div className="flex items-center gap-2.5">
          <input
            id="composer"
            value={draft}
            disabled={Boolean(blocked)}
            onChange={(e) => {
              setDraft(e.target.value);
              if (state !== SEND_STATE.SENDING) setState(SEND_STATE.IDLE);
            }}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.nativeEvent.isComposing) void submit();
            }}
            placeholder={blocked ? "Not available right now" : `Message ${s.name}…`}
            maxLength={4000}
            className="min-h-10 min-w-0 flex-1 rounded-lg bg-transparent px-1 text-sm text-zinc-50 placeholder:text-zinc-500 focus:outline-2 focus:outline-offset-2 focus:outline-violet-600 disabled:cursor-not-allowed"
          />
          <button
            type="button"
            onClick={() => void submit()}
            disabled={disabled || !draft.trim()}
            aria-label="Send message"
            className="flex size-10 flex-none items-center justify-center rounded-[10px] bg-violet-500 text-white hover:bg-violet-400 disabled:cursor-not-allowed disabled:bg-violet-500/30 disabled:text-white/50"
          >
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M5 12h14M13 6l6 6-6 6" />
            </svg>
          </button>
        </div>
        <div
          role="status"
          className={cn(
            "text-[11px]",
            state === SEND_STATE.ERROR ? "text-red-300" : blocked ? "text-amber-300/80" : state === SEND_STATE.SENT ? "text-emerald-300" : "text-zinc-500",
          )}
        >
          {hint}
        </div>
      </div>
    </div>
  );
}
