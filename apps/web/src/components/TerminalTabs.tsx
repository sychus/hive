import { useEffect, useState } from "react";
import type { TerminalTab } from "@hive/contracts";
import { cn } from "../lib/cn";

interface TerminalTabsProps {
  tabs: TerminalTab[];
  active: string;
  creating: boolean;
  onSelect: (id: string) => void;
  onNew: () => void;
  onClose: (id: string) => void;
}

/**
 * The terminal's tab strip. Presentational: the parent owns which tab is active and talks to
 * the server. Closing a tab that runs something (claude, a build) takes a second click.
 */
export function TerminalTabs({ tabs, active, creating, onSelect, onNew, onClose }: TerminalTabsProps) {
  const [confirming, setConfirming] = useState<string | null>(null);
  useEffect(() => {
    if (!confirming) return;
    const t = setTimeout(() => setConfirming(null), 4000);
    return () => clearTimeout(t);
  }, [confirming]);

  const close = (tab: TerminalTab) => {
    if (tab.busy && confirming !== tab.id) return setConfirming(tab.id);
    setConfirming(null);
    onClose(tab.id);
  };

  return (
    <div role="tablist" aria-label="Terminal tabs" className="flex min-w-0 items-center gap-1 overflow-x-auto pb-2">
      {tabs.map((tab) => {
        const selected = tab.id === active;
        const asking = confirming === tab.id;
        return (
          <div
            key={tab.id}
            className={cn(
              "group flex max-w-[260px] shrink-0 items-center rounded-lg border text-[12px]",
              selected ? "border-white/15 bg-white/8 text-zinc-100" : "border-transparent text-zinc-400 hover:bg-white/4 hover:text-zinc-200",
            )}
          >
            <button
              type="button"
              role="tab"
              aria-selected={selected}
              onClick={() => onSelect(tab.id)}
              className="flex min-h-8 min-w-0 items-center gap-2 py-1 pr-1 pl-3"
              title={tab.title}
            >
              <span className={cn("size-1.5 shrink-0 rounded-full", tab.busy ? "bg-working" : "bg-zinc-600")} aria-hidden="true" />
              <span className="truncate font-mono">{tab.title}</span>
            </button>
            <button
              type="button"
              onClick={() => close(tab)}
              aria-label={asking ? `Click again to close ${tab.title} and end what runs in it` : `Close ${tab.title}`}
              className={cn(
                "mr-1 inline-flex h-6 items-center justify-center rounded-md px-1.5 text-[11px]",
                asking ? "bg-red-400/15 text-red-200" : "text-zinc-500 opacity-60 group-hover:opacity-100 hover:bg-white/8 hover:text-zinc-200",
              )}
            >
              {asking ? "End it?" : "×"}
            </button>
          </div>
        );
      })}
      <button
        type="button"
        onClick={onNew}
        disabled={creating}
        aria-label="New terminal tab"
        className="inline-flex min-h-8 shrink-0 items-center rounded-lg px-2.5 text-[15px] text-zinc-400 hover:bg-white/6 hover:text-zinc-100 disabled:opacity-50"
      >
        +
      </button>
    </div>
  );
}
