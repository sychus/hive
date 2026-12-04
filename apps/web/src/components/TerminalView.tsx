import type { HookEvent } from "@hive/contracts";
import { clock } from "../lib/format";
import { Shell } from "./Shell";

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
  visible: boolean;
}

/** The embedded shell, with the live hook feed beside it. */
export function TerminalView({ events, hooks, terminal, persistent, visible }: TerminalViewProps) {
  return (
    <div className="flex min-h-0 min-w-0 flex-1 gap-4 px-6 py-5">
      {terminal ? (
        <Shell visible={visible} persistent={persistent} />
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
