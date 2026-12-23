import { useEffect, useRef, useState } from "react";
import type { SessionTicket, TicketStatus } from "@hive/contracts";
import { setTicket } from "../lib/actions";
import { reasonText } from "../lib/reasons";

const SOURCE_LABEL = { pinned: "pinned", prompt: "from your prompt", branch: "from branch" } as const;

/**
 * Colors by the tracker's own category, never by the status's name (your workflow's names are
 * yours). Deliberately no red or yellow: those two mean "Hive needs you" everywhere else.
 */
const STATUS_STYLE = {
  todo: "bg-zinc-400/15 text-zinc-300",
  "in-progress": "bg-violet-400/15 text-violet-300",
  done: "bg-emerald-400/15 text-emerald-300",
} as const;

/** The status exactly as the tracker names it ("Backlog", "In Progress", "RTA - OTS"...). */
export function TicketStatusChip({ status, className }: { status: TicketStatus | null; className?: string }) {
  if (!status) return null;
  const style = status.category ? STATUS_STYLE[status.category] : STATUS_STYLE.todo;
  return (
    <span className={`flex-none rounded-md px-1.5 py-px text-[11px] font-medium ${style} ${className ?? ""}`} title={`Ticket status: ${status.name}`}>
      {status.name}
    </span>
  );
}

/** A ticket key, as a link when the user configured one. */
export function TicketKey({ ticket, className }: { ticket: SessionTicket; className?: string }) {
  return ticket.url ? (
    <a href={ticket.url} target="_blank" rel="noreferrer noopener" className={`font-mono hover:underline ${className ?? ""}`} onClick={(e) => e.stopPropagation()}>
      {ticket.key}
    </a>
  ) : (
    <span className={`font-mono ${className ?? ""}`}>{ticket.key}</span>
  );
}

/**
 * The "Ticket" row of the status card: which ticket this session works on, where Hive got it,
 * and a way to pin the right one by hand (or unpin, to go back to the detected one).
 */
export function TicketRow({ sessionId, ticket }: { sessionId: string; ticket: SessionTicket | null }) {
  const [editing, setEditing] = useState(false);
  const [value, setValue] = useState("");
  const [error, setError] = useState<string | null>(null);
  const input = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (editing) input.current?.focus();
  }, [editing]);

  const save = async (key: string | null) => {
    setError(null);
    const res = await setTicket(sessionId, key);
    if (!res.ok) return setError(reasonText(res.code));
    setEditing(false);
  };

  if (editing) {
    return (
      <form
        className="flex flex-col gap-1.5 border-b border-white/5 px-3 py-2.5"
        onSubmit={(e) => {
          e.preventDefault();
          void save(value.trim() || null);
        }}
      >
        <div className="flex items-center gap-2">
          <span className="size-2 flex-none rounded-full bg-sky-400" />
          <input
            ref={input}
            value={value}
            onChange={(e) => setValue(e.target.value.toUpperCase())}
            onKeyDown={(e) => e.key === "Escape" && setEditing(false)}
            placeholder="ATS-847"
            aria-label="Ticket key"
            className="min-w-0 flex-1 rounded-md border border-white/12 bg-zinc-950 px-2 py-1 font-mono text-[13px] outline-none focus:border-sky-400/60"
          />
          <button type="submit" className="rounded-md bg-zinc-100 px-2 py-1 text-[12px] font-semibold text-zinc-950 hover:bg-white">
            Pin
          </button>
        </div>
        <div className="flex items-center gap-3 pl-4 text-[11px] text-zinc-500">
          {ticket?.source === "pinned" ? (
            <button type="button" onClick={() => void save(null)} className="hover:text-zinc-200">
              Unpin (use the detected one)
            </button>
          ) : null}
          <button type="button" onClick={() => setEditing(false)} className="hover:text-zinc-200">
            Cancel
          </button>
        </div>
        {error ? <div className="pl-4 text-[11px] text-red-300">{error}</div> : null}
      </form>
    );
  }

  return (
    <div className="group flex items-center gap-2.5 border-b border-white/5 px-3 py-2.5">
      <span className={`size-2 flex-none rounded-full ${ticket ? "bg-sky-400" : "bg-offline"}`} />
      <span className="text-[13px] text-zinc-400">Ticket</span>
      <span className="ml-auto flex min-w-0 flex-col items-end">
        {ticket ? (
          <>
            <TicketKey ticket={ticket} className="text-[13px] font-medium text-sky-300" />
            <TicketStatusChip status={ticket.status} className="mt-1" />
            <span className="text-[11px] text-zinc-500">{SOURCE_LABEL[ticket.source]}</span>
          </>
        ) : (
          <span className="text-[13px] text-zinc-500">None detected</span>
        )}
      </span>
      <button
        type="button"
        onClick={() => {
          setValue(ticket?.key ?? "");
          setEditing(true);
        }}
        aria-label={ticket ? `Change ticket ${ticket.key}` : "Set the ticket"}
        className="rounded-md px-1.5 py-0.5 text-[12px] text-zinc-500 opacity-70 group-hover:opacity-100 hover:bg-white/8 hover:text-zinc-200"
      >
        {ticket ? "Edit" : "Set"}
      </button>
    </div>
  );
}
