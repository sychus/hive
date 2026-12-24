import { useRef, useState } from "react";
import { ATTACHMENT_LIMITS, REASON, type ReasonCode, type SessionView } from "@hive/contracts";
import { readAsBase64, sendMessage } from "../lib/actions";
import { cn } from "../lib/cn";
import { reasonText } from "../lib/reasons";

const SEND_STATE = { IDLE: "idle", SENDING: "sending", SENT: "sent", ERROR: "error" } as const;
type SendState = (typeof SEND_STATE)[keyof typeof SEND_STATE];

const formatSize = (bytes: number) => (bytes < 1024 * 1024 ? `${Math.max(1, Math.round(bytes / 1024))} KB` : `${(bytes / 1024 / 1024).toFixed(1)} MB`);

/**
 * No optimistic copy in the thread: the transcript brings the message back in ~1.5 s,
 * so the composer only reports sending / sent / error.
 */
export function Composer({ s }: { s: SessionView }) {
  const [draft, setDraft] = useState("");
  const [files, setFiles] = useState<File[]>([]);
  const [dragging, setDragging] = useState(false);
  const [state, setState] = useState<SendState>(SEND_STATE.IDLE);
  const [error, setError] = useState<string | null>(null);
  const picker = useRef<HTMLInputElement>(null);

  const blocked = s.messageBlocked ? reasonText(s.messageBlocked) : null;
  const disabled = Boolean(blocked) || state === SEND_STATE.SENDING;
  const canSend = !disabled && (draft.trim().length > 0 || files.length > 0);

  const fail = (code: ReasonCode) => {
    setError(reasonText(code));
    setState(SEND_STATE.ERROR);
  };

  /** Same limits as the server, checked here first so a too-big file never gets uploaded. */
  const addFiles = (incoming: File[]) => {
    if (blocked || incoming.length === 0) return;
    const next = [...files, ...incoming];
    if (next.length > ATTACHMENT_LIMITS.MAX_FILES) return fail(REASON.TOO_MANY_ATTACHMENTS);
    const total = next.reduce((sum, f) => sum + f.size, 0);
    if (next.some((f) => f.size === 0)) return fail(REASON.BAD_ATTACHMENT);
    if (next.some((f) => f.size > ATTACHMENT_LIMITS.MAX_FILE_BYTES) || total > ATTACHMENT_LIMITS.MAX_TOTAL_BYTES) return fail(REASON.ATTACHMENT_TOO_BIG);
    setFiles(next);
    setError(null);
    if (state !== SEND_STATE.SENDING) setState(SEND_STATE.IDLE);
  };

  const submit = async () => {
    const text = draft.trim();
    if (!canSend) return;
    setState(SEND_STATE.SENDING);
    setError(null);
    let uploads;
    try {
      uploads = await Promise.all(files.map(async (f) => ({ name: f.name, data: await readAsBase64(f) })));
    } catch {
      return fail(REASON.BAD_ATTACHMENT);
    }
    const res = await sendMessage(s.sessionId, text, uploads);
    if (res.ok) {
      setDraft("");
      setFiles([]);
      setState(SEND_STATE.SENT);
    } else {
      fail(res.code ?? REASON.UNREACHABLE);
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
          : files.length > 0
            ? "Hive saves the files and types their paths, so Claude opens them itself. It may ask permission to read them."
            : s.activity === "working"
              ? "It's working: your message is queued and read after the current step."
              : "Typed into its iTerm2 tab as if you wrote it there. Enter to send. Drop, paste or attach files to share them.";

  return (
    <div className="w-full px-7 pb-6">
      <div
        onDragOver={(e) => {
          if (blocked || !e.dataTransfer.types.includes("Files")) return;
          e.preventDefault();
          setDragging(true);
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={(e) => {
          e.preventDefault();
          setDragging(false);
          addFiles(Array.from(e.dataTransfer.files));
        }}
        className={cn(
          "flex flex-col gap-2 rounded-2xl border bg-panel px-4 py-3",
          state === SEND_STATE.ERROR ? "border-red-400/40" : dragging ? "border-violet-400/70" : "border-white/10",
        )}
      >
        {files.length > 0 && (
          <ul className="flex flex-wrap gap-2" aria-label="Attached files">
            {files.map((f, i) => (
              <li key={`${f.name}-${i}`} className="flex items-center gap-1.5 rounded-lg bg-white/5 py-1 pl-2.5 pr-1 text-xs text-zinc-200">
                <span className="max-w-48 truncate">{f.name}</span>
                <span className="text-zinc-500">{formatSize(f.size)}</span>
                <button
                  type="button"
                  disabled={state === SEND_STATE.SENDING}
                  onClick={() => setFiles(files.filter((_, j) => j !== i))}
                  aria-label={`Remove ${f.name}`}
                  className="flex size-5 items-center justify-center rounded-md text-zinc-400 hover:bg-white/10 hover:text-zinc-100 disabled:opacity-40"
                >
                  ×
                </button>
              </li>
            ))}
          </ul>
        )}
        <label htmlFor="composer" className="sr-only">Message for {s.name}</label>
        <div className="flex items-center gap-2.5">
          <input ref={picker} type="file" multiple hidden onChange={(e) => { addFiles(Array.from(e.target.files ?? [])); e.target.value = ""; }} />
          <button
            type="button"
            onClick={() => picker.current?.click()}
            disabled={disabled}
            aria-label="Attach files"
            className="flex size-10 flex-none items-center justify-center rounded-[10px] text-zinc-400 hover:bg-white/5 hover:text-zinc-100 disabled:cursor-not-allowed disabled:opacity-40"
          >
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M21 11.5l-8.6 8.6a5.5 5.5 0 0 1-7.8-7.8l8.6-8.6a3.7 3.7 0 0 1 5.2 5.2l-8.6 8.6a1.8 1.8 0 0 1-2.6-2.6l7.9-7.9" />
            </svg>
          </button>
          <input
            id="composer"
            value={draft}
            disabled={Boolean(blocked)}
            onChange={(e) => {
              setDraft(e.target.value);
              if (state !== SEND_STATE.SENDING) setState(SEND_STATE.IDLE);
            }}
            onPaste={(e) => {
              // Screenshots arrive as clipboard files; plain text pastes as usual.
              const pasted = Array.from(e.clipboardData.files);
              if (pasted.length === 0) return;
              e.preventDefault();
              addFiles(pasted);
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
            disabled={!canSend}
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
