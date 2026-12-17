import type { Integrations, LimitWindow, PlanLimits, SessionView } from "@hive/contracts";
import { useState } from "react";
import { refreshLimits } from "../lib/actions";
import { ago, resetsIn, usd } from "../lib/format";
import { onlineCost } from "../lib/status";

function barColor(pct: number) {
  if (pct >= 90) return "bg-red-400";
  if (pct >= 70) return "bg-attention";
  return "bg-violet-400";
}

function textColor(pct: number) {
  if (pct >= 90) return "text-red-300";
  if (pct >= 70) return "text-amber-300";
  return "text-violet-300";
}

/** The window's reset time passed (or there is none): what the card shows is stale. */
const isStale = (w: LimitWindow | null, now: number) => !w || w.resetsAt * 1000 <= now;

function Window({ label, w, now }: { label: string; w: LimitWindow | null; now: number }) {
  if (!w) {
    return (
      <div className="flex items-baseline justify-between text-[13px]">
        <span>{label}</span>
        <span className="text-zinc-500">no data</span>
      </div>
    );
  }
  const pct = Math.min(100, w.usedPercentage);
  return (
    <div className="flex flex-col gap-1.5">
      <div className="flex items-baseline gap-2">
        <span className="text-[13px] font-medium">{label}</span>
        <span className={`ml-auto text-lg font-semibold ${textColor(pct)}`}>{Math.round(pct)}%</span>
      </div>
      <div className="h-1.5 overflow-hidden rounded-full bg-white/8">
        <div className={`h-1.5 rounded-full ${barColor(pct)}`} style={{ width: `${pct}%` }} />
      </div>
      <div className="text-[11px] text-zinc-400">{resetsIn(w.resetsAt, now)}</div>
    </div>
  );
}

interface LimitsCardProps {
  limits: PlanLimits;
  sessions: SessionView[];
  integrations: Integrations;
  now: number;
}

export function LimitsCard({ limits, sessions, integrations, now }: LimitsCardProps) {
  const cost = onlineCost(sessions);
  const [refreshing, setRefreshing] = useState(false);
  const canRefresh = integrations.statusline && (isStale(limits.fiveHour, now) || isStale(limits.sevenDay, now));
  const refresh = async () => {
    setRefreshing(true);
    await refreshLimits();
    // The fresh snapshot arrives through the stream; give it a beat before re-enabling.
    setTimeout(() => setRefreshing(false), 1_500);
  };
  return (
    <section aria-label="Plan limits" className="mx-1 flex flex-col gap-3 rounded-[14px] border border-violet-500/30 bg-gradient-to-b from-violet-500/10 to-violet-500/2 p-3.5">
      <div className="flex items-baseline justify-between">
        <h2 className="text-xs font-semibold tracking-wider text-violet-300">PLAN LIMITS</h2>
        <span className="font-mono text-[10px] text-zinc-400">{limits.updatedAt ? ago(limits.updatedAt, now) : ""}</span>
      </div>
      {integrations.statusline ? (
        <>
          <Window label="5-hour session" w={limits.fiveHour} now={now} />
          <Window label="Weekly" w={limits.sevenDay} now={now} />
          {cost.count > 0 ? (
            <div
              className="flex items-end justify-between border-t border-white/8 pt-2.5"
              title="Claude Code's estimate at API list prices for the sessions running now. Not what a subscription plan bills."
            >
              <div className="flex flex-col">
                <span className="text-[13px] font-medium">API-equivalent cost</span>
                <span className="text-[11px] text-zinc-400">{cost.count} active {cost.count === 1 ? "session" : "sessions"}</span>
              </div>
              <span className="text-lg font-semibold text-violet-300">
                {usd(cost.usd)}
                {cost.partial ? "+" : ""}
              </span>
            </div>
          ) : null}
          {canRefresh ? (
            <button
              type="button"
              onClick={() => void refresh()}
              disabled={refreshing}
              className="rounded-lg border border-violet-400/40 bg-violet-500/15 px-2.5 py-1.5 text-xs font-medium text-violet-200 hover:bg-violet-500/25 disabled:opacity-50"
            >
              {refreshing ? "Refreshing…" : "Window reset · refresh limits"}
            </button>
          ) : null}
        </>
      ) : (
        <p className="text-xs leading-relaxed text-zinc-400">
          The status line integration isn't installed. Run <code className="font-mono text-violet-300">pnpm install-integrations</code>.
        </p>
      )}
    </section>
  );
}
