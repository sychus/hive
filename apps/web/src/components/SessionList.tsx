import type { ReactNode } from "react";
import type { Integrations, PlanLimits, SessionView } from "@hive/contracts";
import { cn } from "../lib/cn";
import { ago } from "../lib/format";
import { projectLabel } from "../lib/project";
import { ACTIVITY_STYLE, isCritical, needsYou, permissionStyle } from "../lib/status";
import { TrashIcon } from "./DeleteSessionDialog";
import { LimitsCard } from "./LimitsCard";
import { NotifyToggle } from "./NotifyToggle";

export const FILTER = { ALL: "all", WAITING: "waiting", WORKING: "working" } as const;
export type Filter = (typeof FILTER)[keyof typeof FILTER];

function Chip({ className, children }: { className: string; children: ReactNode }) {
  return <span className={cn("inline-flex items-center gap-1 rounded-full px-1.5 py-0.5 font-mono text-[10px]", className)}>{children}</span>;
}

interface RowProps {
  s: SessionView;
  selected: boolean;
  onSelect: () => void;
  onDelete: () => void;
  now: number;
}

/** The row is a button, so the trash button is its sibling, not its child. */
function SessionRow({ s, selected, onSelect, onDelete, now }: RowProps) {
  return (
    <div className="group relative">
      <RowButton s={s} selected={selected} onSelect={onSelect} now={now} />
      <div className="absolute right-2 bottom-2 flex items-center gap-0.5">
        <button
          type="button"
          onClick={onDelete}
          aria-label={`Delete session ${s.name}`}
          title="Delete session"
          className="flex size-8 items-center justify-center rounded-lg text-red-400 opacity-0 hover:bg-red-500/15 hover:text-red-300 focus:opacity-100 group-hover:opacity-100"
        >
          <TrashIcon />
        </button>
        <NotifyToggle s={s} compact />
      </div>
    </div>
  );
}

function RowButton({ s, selected, onSelect, now }: Omit<RowProps, "onDelete">) {
  const style = ACTIVITY_STYLE[s.activity];
  const perm = permissionStyle(s.permissionMode);
  return (
    <button
      type="button"
      onClick={onSelect}
      aria-current={selected}
      className={cn(
        "flex w-full items-start gap-3 rounded-xl border p-3 text-left hover:bg-white/4",
        selected ? "border-white/12 bg-white/6" : "border-transparent",
      )}
    >
      <span className={cn("mt-[5px] size-[9px] flex-none rounded-full", style.dot)} />
      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="flex items-center gap-1.5">
          <span className="truncate text-sm font-semibold">{s.name}</span>
          {s.ticket ? (
            <span className="flex-none rounded-md bg-sky-400/12 px-1.5 py-px font-mono text-[11px] text-sky-300" title={s.ticket.status ? `Working on ${s.ticket.key} · ${s.ticket.status.name}` : `Working on ${s.ticket.key}`}>
              {s.ticket.key}
            </span>
          ) : null}
          <span className="flex-1" />
          <span className="font-mono text-[11px] text-zinc-500">{ago(s.lastActivityAt, now)}</span>
        </span>
        <span className={cn("text-[13px]", style.text, style.needsYou && "font-medium")}>{style.label}</span>
        <span className="truncate text-xs text-zinc-400">
          {projectLabel(s)}
        </span>
        <span className="mt-1 flex flex-wrap gap-1">
          {s.online ? (
            <Chip className="bg-emerald-400/10 text-emerald-300">
              <span className="size-[5px] rounded-full bg-done" />ONLINE
            </Chip>
          ) : (
            <Chip className="bg-white/5 text-zinc-400">OFFLINE</Chip>
          )}
          {s.remote ? <Chip className="bg-sky-400/10 text-remote">REMOTE</Chip> : null}
          <Chip className={perm.chip}>{perm.short}</Chip>
        </span>
      </span>
    </button>
  );
}

interface SessionListProps {
  sessions: SessionView[];
  selectedId: string | null;
  onSelect: (id: string) => void;
  onDelete: (s: SessionView) => void;
  filter: Filter;
  onFilter: (f: Filter) => void;
  limits: PlanLimits;
  integrations: Integrations;
  now: number;
}

export function SessionList({ sessions, selectedId, onSelect, onDelete, filter, onFilter, limits, integrations, now }: SessionListProps) {
  const online = sessions.filter((s) => s.online);
  const waitingCount = online.filter(needsYou).length;
  const visible = sessions.filter(
    (s) => filter === FILTER.ALL || (filter === FILTER.WAITING && needsYou(s)) || (filter === FILTER.WORKING && s.activity === "working"),
  );
  const waiting = visible.filter(needsYou).sort((a, b) => Number(isCritical(b)) - Number(isCritical(a)));
  const anyCritical = online.some(isCritical);
  const rest = visible.filter((s) => !needsYou(s));

  const summary = [
    { n: online.length, label: "ONLINE", className: "text-emerald-300" },
    { n: waitingCount, label: "NEED YOU", className: anyCritical ? "text-red-300" : "text-amber-300" },
    { n: online.filter((s) => s.remote).length, label: "REMOTE", className: "text-sky-300" },
    { n: sessions.length - online.length, label: "OFFLINE", className: "text-zinc-400" },
  ];
  const filters: { key: Filter; label: string }[] = [
    { key: FILTER.ALL, label: "All" },
    { key: FILTER.WAITING, label: `Need you · ${waitingCount}` },
    { key: FILTER.WORKING, label: "Working" },
  ];

  return (
    <aside aria-label="Sessions" className="flex w-[310px] flex-none flex-col gap-3.5 overflow-y-auto border-r border-line px-3 py-4">
      <LimitsCard limits={limits} sessions={sessions} integrations={integrations} now={now} />

      <div className="mx-1 grid grid-cols-4 gap-1.5">
        {summary.map((m) => (
          <div key={m.label} className="rounded-[10px] border border-white/6 bg-panel/60 px-1 py-2 text-center">
            <div className={cn("text-lg font-semibold", m.className)}>{m.n}</div>
            <div className="text-[9.5px] tracking-wide text-zinc-400">{m.label}</div>
          </div>
        ))}
      </div>

      {!integrations.hooks ? (
        <p className="mx-1 rounded-[10px] border border-amber-400/25 bg-amber-400/6 p-2.5 text-xs leading-relaxed text-amber-200/90">
          Without hooks Hive can't tell which session needs you: “idle” looks the same whether it finished or is waiting for approval. Run{" "}
          <code className="font-mono text-amber-300">pnpm install-integrations</code>.
        </p>
      ) : null}

      <div className="flex gap-1 px-1">
        {filters.map((f) => (
          <button
            key={f.key}
            type="button"
            aria-pressed={filter === f.key}
            onClick={() => onFilter(f.key)}
            className={cn(
              "min-h-8 rounded-full border px-2.5 text-xs font-medium",
              filter === f.key ? "border-zinc-50 bg-zinc-50 text-zinc-950" : "border-white/12 text-zinc-400 hover:text-zinc-200",
            )}
          >
            {f.label}
          </button>
        ))}
      </div>

      {waiting.length > 0 ? <div className={cn("px-2 text-[11px] font-semibold tracking-wider", anyCritical ? "text-critical" : "text-attention")}>NEED YOU</div> : null}
      <div className="flex flex-col gap-1">
        {waiting.map((s) => (
          <SessionRow key={s.sessionId} s={s} selected={s.sessionId === selectedId} onSelect={() => onSelect(s.sessionId)} onDelete={() => onDelete(s)} now={now} />
        ))}
      </div>
      {rest.length > 0 ? <div className="px-2 pt-1 text-[11px] font-semibold tracking-wider text-zinc-500">EVERYTHING ELSE</div> : null}
      <div className="flex flex-col gap-1">
        {rest.map((s) => (
          <SessionRow key={s.sessionId} s={s} selected={s.sessionId === selectedId} onSelect={() => onSelect(s.sessionId)} onDelete={() => onDelete(s)} now={now} />
        ))}
      </div>
      {visible.length === 0 ? <p className="px-2 text-[13px] text-zinc-500">Nothing matches this filter.</p> : null}
    </aside>
  );
}
