import { useEffect, useState } from "react";
import type { HookEvent, TerminalTab } from "@hive/contracts";
import { closeTerminalTab, newTerminalTab } from "../lib/actions";
import { clock } from "../lib/format";
import { Shell } from "./Shell";
import { TerminalTabs } from "./TerminalTabs";

const MAIN = "main";
const STORED_TAB = "hive.terminal.tab";

const EVENT_COLOR: Record<string, string> = {
  Notification: "text-amber-300",
  Stop: "text-emerald-300",
  SubagentStop: "text-violet-300",
  SessionStart: "text-sky-300",
  UserPromptSubmit: "text-zinc-400",
};

interface TerminalViewProps {
  events: HookEvent[];
  hooks: boolean;
  /** False in demo mode: the server never serves a shell there. */
  terminal: boolean;
  /** The shell runs in Hive's tmux and survives a closed page or a server restart. */
  persistent: boolean;
  /** Tabs (tmux sessions), oldest first; empty until the first one exists. */
  tabs: TerminalTab[];
  visible: boolean;
}

/** The embedded shell, with the live hook feed beside it. */
export function TerminalView({ events, hooks, terminal, persistent, tabs, visible }: TerminalViewProps) {
  const [active, setActive] = useState<string>(() => localStorage.getItem(STORED_TAB) ?? MAIN);
  const [creating, setCreating] = useState(false);
  // A tab created a moment ago may not be in the snapshot yet: don't fall back away from it.
  const [justCreated, setJustCreated] = useState<string | null>(null);

  // Before any tab exists, "main" stands in: connecting to it creates it.
  const shown: TerminalTab[] = tabs.length > 0 ? tabs : [{ id: MAIN, title: "~", busy: false }];
  const current = shown.some((t) => t.id === active) || active === justCreated ? active : shown[0]!.id;

  useEffect(() => {
    localStorage.setItem(STORED_TAB, current);
    if (justCreated && tabs.some((t) => t.id === justCreated)) setJustCreated(null);
  }, [current, justCreated, tabs]);

  const openTab = async () => {
    setCreating(true);
    const id = await newTerminalTab();
    setCreating(false);
    if (id) {
      setJustCreated(id);
      setActive(id);
    }
  };

  const closeTab = async (id: string) => {
    const index = shown.findIndex((t) => t.id === id);
    if (!(await closeTerminalTab(id))) return;
    if (id === current) setActive(shown[index + 1]?.id ?? shown[index - 1]?.id ?? MAIN);
  };

  return (
    <div className="flex min-h-0 min-w-0 flex-1 gap-4 px-6 py-5">
      {terminal ? (
        <div className="flex min-h-0 min-w-0 flex-1 flex-col">
          {persistent ? (
            <TerminalTabs tabs={shown} active={current} creating={creating} onSelect={setActive} onNew={() => void openTab()} onClose={(id) => void closeTab(id)} />
          ) : null}
          {/* One live connection: the active tab. Switching remounts it and tmux redraws. */}
          <Shell key={current} visible={visible} persistent={persistent} tab={current} />
        </div>
      ) : (
        <section className="flex flex-1 items-center justify-center rounded-2xl border border-dashed border-white/15 bg-panel/50 p-5 text-center">
          <div>
            <div className="text-[15px] font-semibold">The terminal is off in demo mode</div>
            <p className="mt-1 text-[13px] text-zinc-400">
              It's a real shell on this machine. Run <code className="font-mono text-violet-300">pnpm start</code> to use it.
            </p>
          </div>
        </section>
      )}

      <aside className="flex w-[340px] shrink-0 flex-col gap-2 overflow-y-auto">
        <div className="flex items-baseline justify-between">
          <h2 className="text-lg font-semibold">Live events</h2>
          <span className="font-mono text-xs text-zinc-500">hooks → events.jsonl</span>
        </div>
        {!hooks ? <p className="text-[13px] text-zinc-500">Hooks aren't installed yet.</p> : null}
        {hooks && events.length === 0 ? <p className="text-[13px] text-zinc-500">No events yet.</p> : null}
        <div className="flex flex-col">
          {events.map((e, i) => (
            <div key={`${e.at}-${i}`} className="flex flex-col gap-0.5 border-b border-white/5 py-2 text-[13px]">
              <div className="flex items-baseline gap-2">
                <span className="font-mono text-[11px] text-zinc-500">{clock(e.at)}</span>
                <span className={`font-mono text-[11px] ${EVENT_COLOR[e.event] ?? "text-zinc-400"}`}>{e.event}</span>
                <span className="truncate text-zinc-300">{e.sessionName ?? e.sessionId.slice(0, 8)}</span>
              </div>
              {e.detail ? <span className="truncate text-zinc-400">{e.detail}</span> : null}
            </div>
          ))}
        </div>
      </aside>
    </div>
  );
}
