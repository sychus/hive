import type { HookEvent } from "@hive/contracts";
import { clock } from "../lib/format";

const EVENT_COLOR: Record<string, string> = {
  Notification: "text-amber-300",
  Stop: "text-emerald-300",
  SubagentStop: "text-violet-300",
  SessionStart: "text-sky-300",
  UserPromptSubmit: "text-zinc-400",
};

/** The embedded terminal (xterm.js + node-pty) is on the roadmap. Meanwhile: the live hook feed. */
export function TerminalView({ events, hooks }: { events: HookEvent[]; hooks: boolean }) {
  return (
    <div className="flex flex-1 flex-col gap-4 overflow-y-auto px-6 py-5">
      <section className="rounded-2xl border border-dashed border-white/15 bg-panel/50 p-5">
        <div className="text-[15px] font-semibold">An embedded terminal is on the roadmap</div>
        <p className="mt-1 text-[13px] leading-relaxed text-zinc-400">
          It will be a real shell on this machine, so it comes after the read-only core, and with mandatory authentication
          before Hive is ever reachable beyond localhost.
        </p>
      </section>

      <section className="flex flex-col gap-2">
        <div className="flex items-baseline justify-between">
          <h2 className="text-lg font-semibold">Live events</h2>
          <span className="font-mono text-xs text-zinc-500">hooks → events.jsonl</span>
        </div>
        {!hooks ? <p className="text-[13px] text-zinc-500">Hooks aren't installed yet.</p> : null}
        {hooks && events.length === 0 ? <p className="text-[13px] text-zinc-500">No events yet.</p> : null}
        <div className="flex flex-col">
          {events.map((e, i) => (
            <div key={`${e.at}-${i}`} className="grid grid-cols-[52px_150px_120px_minmax(0,1fr)] items-baseline gap-2.5 border-b border-white/5 py-2 text-[13px]">
              <span className="font-mono text-[11px] text-zinc-500">{clock(e.at)}</span>
              <span className={`font-mono text-[11px] ${EVENT_COLOR[e.event] ?? "text-zinc-400"}`}>{e.event}</span>
              <span className="truncate text-zinc-300">{e.sessionName ?? e.sessionId.slice(0, 8)}</span>
              <span className="truncate text-zinc-400">{e.detail}</span>
            </div>
          ))}
        </div>
      </section>
    </div>
  );
}
