import type { Snapshot } from "@hive/contracts";
import type { Connection } from "../hooks/useSnapshot";
import { cn } from "../lib/cn";
import { compact, totalTokens, usd } from "../lib/format";
import { isCritical, needsYou, onlineCost, runningAgents } from "../lib/status";

export const VIEW = { SESSIONS: "sessions", TERMINAL: "terminal" } as const;
export type View = (typeof VIEW)[keyof typeof VIEW];

interface TopBarProps {
  snapshot: Snapshot | null;
  connection: Connection;
  view: View;
  onView: (v: View) => void;
  /** Set only while the browser has not been asked yet; null hides the button. */
  onEnableNotifications: (() => void) | null;
}

export function TopBar({ snapshot, connection, view, onView, onEnableNotifications }: TopBarProps) {
  const online = snapshot?.sessions.filter((s) => s.online) ?? [];
  const waiting = online.filter(needsYou).length;
  const anyCritical = online.some(isCritical);
  const agents = online.reduce((n, s) => n + runningAgents(s), 0);
  const tokens = online.reduce((n, s) => n + totalTokens(s.usage), 0);
  const { usd: cost, partial: costPartial } = onlineCost(snapshot?.sessions ?? []);
  const five = snapshot?.limits.fiveHour;
  const week = snapshot?.limits.sevenDay;

  const tabs: { key: View; label: string; badge?: number }[] = [
    { key: VIEW.SESSIONS, label: "Sessions", badge: waiting },
    { key: VIEW.TERMINAL, label: "Terminal" },
  ];

  return (
    <header className="relative flex flex-wrap items-center gap-4 border-b border-line bg-canvas/80 px-6 py-3.5 backdrop-blur">
      <div className="pointer-events-none absolute top-0 left-0 h-28 w-[520px] bg-radial-[at_20%_0%] from-violet-600/30 to-transparent to-70%" />
      <div className="relative flex items-center gap-2.5">
        <div className="flex size-[30px] items-center justify-center rounded-[9px] bg-gradient-to-br from-violet-500 to-sky-400">
          {/* A honeycomb cell: the hive's unit. */}
          <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinejoin="round" className="text-zinc-950" aria-hidden="true">
            <path d="M12 2.5 20.5 7.25v9.5L12 21.5 3.5 16.75v-9.5Z" />
            <path d="M12 8.2 15.3 10.1v3.8L12 15.8 8.7 13.9v-3.8Z" fill="currentColor" />
          </svg>
        </div>
        <span className="text-base font-semibold tracking-tight">Hive</span>
      </div>

      <nav aria-label="Views" className="relative flex gap-1 rounded-[10px] border border-white/6 bg-white/4 p-1">
        {tabs.map((t) => (
          <button
            key={t.key}
            type="button"
            aria-pressed={view === t.key}
            onClick={() => onView(t.key)}
            className={cn(
              "inline-flex min-h-9 items-center gap-2 rounded-[7px] px-3.5 text-[13px] font-medium",
              view === t.key ? "bg-white/10 text-zinc-50" : "text-zinc-400 hover:text-zinc-200",
            )}
          >
            {t.label}
            {t.badge ? (
              <span className={cn("inline-flex h-[18px] min-w-[18px] items-center justify-center rounded-full px-1.5 text-[11px] font-bold", anyCritical ? "bg-critical text-red-950" : "bg-attention text-amber-950")}>
                {t.badge}
              </span>
            ) : null}
          </button>
        ))}
      </nav>

      <div className="flex-1" />

      <div className="relative flex flex-wrap items-center gap-4 text-[13px] text-zinc-400">
        <span><b className="font-semibold text-zinc-50">{online.length}</b> online</span>
        <span><b className="font-semibold text-zinc-50">{agents}</b> agents working</span>
        <span><b className="font-semibold text-zinc-50">{compact(tokens)}</b> tokens</span>
        <span title="Estimated cost at API list prices (not what a subscription plan bills)">
          <b className="font-semibold text-zinc-50">≈ {usd(cost)}{costPartial ? "+" : ""}</b> API equiv.
        </span>
        {five || week ? (
          <span className="inline-flex items-center gap-2 rounded-full border border-amber-400/30 bg-amber-400/10 px-2.5 py-1 text-amber-300">
            5 h <b>{five ? `${Math.round(five.usedPercentage)}%` : "—"}</b>
            <span className="text-amber-300/50">·</span>
            week <b>{week ? `${Math.round(week.usedPercentage)}%` : "—"}</b>
          </span>
        ) : null}
        {onEnableNotifications ? (
          <button
            type="button"
            onClick={onEnableNotifications}
            className="rounded-full border border-violet-400/40 bg-violet-500/15 px-3 py-1 text-xs font-medium text-violet-200 hover:bg-violet-500/25"
          >
            Enable notifications
          </button>
        ) : null}
        <span
          className={cn(
            "inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 font-mono text-[11px]",
            connection === "live" ? "border-emerald-400/35 text-emerald-300" : "border-red-400/35 text-red-300",
          )}
        >
          <span className={cn("size-1.5 rounded-full", connection === "live" ? "bg-done" : "bg-red-400")} />
          {connection === "live" ? "localhost · live" : connection === "connecting" ? "connecting…" : "disconnected"}
        </span>
      </div>
    </header>
  );
}
