import { useState } from "react";
import type { SessionView } from "@hive/contracts";
import { setNotify } from "../lib/actions";
import { cn } from "../lib/cn";

/** Per-session checkbox for desktop notifications. Shows the click at once, then the server's truth. */
export function NotifyToggle({ s, compact = false }: { s: SessionView; compact?: boolean }) {
  const [pending, setPending] = useState<boolean | null>(null);
  const checked = pending ?? s.notify;

  const toggle = async (next: boolean) => {
    setPending(next);
    await setNotify(s.sessionId, next);
    // The next snapshot carries the stored value; drop the local override shortly after.
    setTimeout(() => setPending(null), 2000);
  };

  return (
    <label
      title={checked ? "Desktop notifications on" : "Notify me about this session"}
      className={cn(
        "flex cursor-pointer items-center gap-1.5 rounded-lg select-none",
        compact ? "px-1.5 py-1" : "min-h-10 justify-between rounded-[10px] border border-white/10 px-3.5",
        checked ? "text-violet-300" : "text-zinc-500 hover:text-zinc-300",
      )}
    >
      {compact ? null : <span className="text-[13px] text-zinc-300">Desktop notifications</span>}
      <span className="flex items-center gap-1.5">
        <svg width="14" height="14" viewBox="0 0 24 24" fill={checked ? "currentColor" : "none"} stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="M6 8a6 6 0 1 1 12 0c0 7 3 9 3 9H3s3-2 3-9M10.3 21a1.94 1.94 0 0 0 3.4 0" />
        </svg>
        <input
          type="checkbox"
          checked={checked}
          onChange={(e) => void toggle(e.target.checked)}
          aria-label={`Desktop notifications for ${s.name}`}
          className="size-3.5 cursor-pointer accent-violet-500"
        />
      </span>
    </label>
  );
}
