import type { SessionView } from "@hive/contracts";
import { cn } from "../lib/cn";
import { ago, compact, shortPath, totalTokens, usd } from "../lib/format";
import { ACTIVITY_STYLE, permissionStyle, runningAgents } from "../lib/status";
import { TrashIcon } from "./DeleteSessionDialog";
import { NotifyToggle } from "./NotifyToggle";
import { TicketRow } from "./TicketRow";

function Heading({ children }: { children: string }) {
  return <h2 className="text-xs font-semibold tracking-wider text-zinc-400">{children}</h2>;
}

const AGENT_DOT = {
  running: "bg-working animate-ring-working",
  done: "bg-done",
  stale: "bg-zinc-600",
} as const;

const AGENT_LABEL = { running: "working", done: "done", stale: "inactive" } as const;

export function DetailRail({ s, now, onDelete }: { s: SessionView; now: number; onDelete: () => void }) {
  const style = ACTIVITY_STYLE[s.activity];
  const perm = permissionStyle(s.permissionMode);
  const running = runningAgents(s);
  const total = totalTokens(s.usage);

  const statusRows = [
    { label: "Process", value: s.online ? `Online · pid ${s.pid}` : "Offline", dot: s.online ? "bg-done" : "bg-offline" },
    { label: "Activity", value: s.online ? style.detail : "—", dot: s.online ? style.dot.split(" ")[0] : "bg-offline" },
    { label: "Remote Control", value: s.remote ? "On" : "Off", dot: s.remote ? "bg-remote" : "bg-offline" },
    { label: "Permissions", value: perm.long, dot: "bg-violet-400" },
    { label: "Subagents", value: `${running} of ${s.agents.length} active`, dot: running ? "bg-working" : "bg-offline" },
  ];

  const usageParts = [
    { label: "Cache read", value: s.usage.cacheRead, color: "bg-violet-500" },
    { label: "Cache write", value: s.usage.cacheWrite5m + s.usage.cacheWrite1h, color: "bg-sky-400" },
    { label: "Output", value: s.usage.output, color: "bg-emerald-400" },
    { label: "Input", value: s.usage.input, color: "bg-pink-400" },
  ];

  const visibleAgents = s.agents.filter((a) => a.state !== "stale").slice(0, 8);
  const staleCount = s.agents.length - s.agents.filter((a) => a.state !== "stale").length;

  return (
    <aside aria-label="Details" className="hidden w-[320px] flex-none flex-col gap-6 overflow-y-auto border-l border-line p-5 lg:flex">
      <section className="flex flex-col gap-2.5">
        <Heading>STATUS</Heading>
        <div className="overflow-hidden rounded-xl border border-white/7 bg-panel/60">
          <TicketRow key={s.sessionId} sessionId={s.sessionId} ticket={s.ticket} />
          {statusRows.map((r) => (
            <div key={r.label} className="flex items-center gap-2.5 border-b border-white/5 px-3 py-2.5 last:border-b-0">
              <span className={cn("size-2 flex-none rounded-full", r.dot)} />
              <span className="text-[13px] text-zinc-400">{r.label}</span>
              <span className="ml-auto text-right text-[13px] font-medium">{r.value}</span>
            </div>
          ))}
        </div>
      </section>

      <section className="flex flex-col gap-3">
        <Heading>USAGE</Heading>
        <div className="flex flex-wrap items-baseline gap-2">
          <span className="text-[30px] font-semibold tracking-tight">{compact(total)}</span>
          <span className="text-[13px] text-zinc-400">tokens · ≈ {usd(s.costUsd)}{s.costPartial ? "+" : ""} API equiv.</span>
        </div>
        {s.costPartial ? <div className="text-xs text-zinc-500">Some usage is from a model with no known price and isn't counted.</div> : null}
        {s.statuslineCostUsd !== null ? (
          <div className="text-xs text-zinc-400">Claude Code reports {usd(s.statuslineCostUsd)} for this session.</div>
        ) : null}
        <div className="flex h-2 overflow-hidden rounded-full bg-zinc-900">
          {usageParts.map((u) => (
            <div key={u.label} className={u.color} style={{ width: total ? `${(u.value / total) * 100}%` : "0%" }} />
          ))}
        </div>
        <div className="grid grid-cols-2 gap-x-3 gap-y-2">
          {usageParts.map((u) => (
            <div key={u.label} className="flex items-center gap-2 text-xs">
              <span className={cn("size-2 rounded-[2px]", u.color)} />
              <span className="text-zinc-400">{u.label}</span>
              <span className="ml-auto font-mono text-zinc-200">{compact(u.value)}</span>
            </div>
          ))}
        </div>
      </section>

      <section className="flex flex-col gap-2.5">
        <Heading>{`AGENTS · ${running} OF ${s.agents.length} WORKING`}</Heading>
        {visibleAgents.map((a) => (
          <div key={a.id} className="flex items-start gap-2.5 rounded-xl border border-white/7 bg-panel/60 px-3 py-2.5">
            <span className={cn("mt-[5px] size-2 flex-none rounded-full", AGENT_DOT[a.state])} />
            <div className="min-w-0 flex-1">
              <div className="truncate text-[13px] font-medium">{a.description}</div>
              <div className="mt-0.5 truncate font-mono text-[11px] text-zinc-400">
                {a.type} · {AGENT_LABEL[a.state]} · {ago(a.lastActivityAt, now)} · {compact(totalTokens(a.usage))}
              </div>
            </div>
          </div>
        ))}
        {s.agents.length === 0 ? <p className="text-[13px] text-zinc-500">No subagents in this session.</p> : null}
        {staleCount > 0 ? <p className="text-xs text-zinc-500">+ {staleCount} with no recent activity</p> : null}
      </section>

      <section className="flex flex-col gap-2.5">
        <Heading>SESSION</Heading>
        <div className="font-mono text-xs leading-relaxed text-zinc-400">
          {shortPath(s.cwd)}
          <br />
          {s.version ? `Claude Code ${s.version}` : ""}
        </div>
        <NotifyToggle s={s} />
        <button
          type="button"
          onClick={onDelete}
          className="flex min-h-10 items-center justify-center gap-2 rounded-[10px] border border-red-500/40 px-3.5 text-[13px] font-medium text-red-300 hover:bg-red-500/10"
        >
          <TrashIcon />
          Delete session
        </button>
        {["Restart session", "Bring iTerm2 tab to front"].map((label) => (
          <button
            key={label}
            type="button"
            disabled
            title="On the roadmap"
            className="flex min-h-10 cursor-not-allowed items-center justify-between rounded-[10px] border border-white/10 px-3.5 text-[13px] text-zinc-500"
          >
            {label}
            <span className="font-mono text-[10px]">SOON</span>
          </button>
        ))}
      </section>
    </aside>
  );
}
