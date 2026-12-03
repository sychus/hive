import type { Integrations, LimitWindow, PlanLimits } from "@hive/contracts";
import { ago, resetsIn } from "../lib/format";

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
  integrations: Integrations;
  now: number;
}

export function LimitsCard({ limits, integrations, now }: LimitsCardProps) {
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
        </>
      ) : (
        <p className="text-xs leading-relaxed text-zinc-400">
          The status line integration isn't installed. Run <code className="font-mono text-violet-300">pnpm install-integrations</code>.
        </p>
      )}
    </section>
  );
}
