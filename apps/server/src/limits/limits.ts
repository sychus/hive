import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import type { LimitWindow, PlanLimits } from "@hive/contracts";
import { isObject, num, str } from "../shared/json.ts";

/**
 * One file per session, written by scripts/statusline-tee.sh from the status line JSON:
 * { at, session_id, cost_usd, rate_limits }.
 * `rate_limits` is account-wide and may be absent (docs: only Pro/Max/Ultra, only after the
 * first API response), so the newest file that HAS a window wins, window by window.
 */
export interface StatuslineRecord {
  at: number;
  sessionId: string;
  costUsd: number | null;
  fiveHour: LimitWindow | null;
  sevenDay: LimitWindow | null;
}

function readWindow(raw: unknown, nowSec: number): LimitWindow | null {
  if (!isObject(raw)) return null;
  const used = num(raw.used_percentage);
  const resetsAt = num(raw.resets_at);
  if (used === null || resetsAt === null) return null;
  // A window whose reset time has passed is stale: Claude Code itself drops it.
  if (resetsAt <= nowSec) return null;
  return { usedPercentage: used, resetsAt };
}

export function parseStatuslineRecord(raw: unknown, nowSec: number): StatuslineRecord | null {
  if (!isObject(raw)) return null;
  const at = num(raw.at);
  const sessionId = str(raw.session_id);
  if (at === null || !sessionId) return null;
  const limits = isObject(raw.rate_limits) ? raw.rate_limits : {};
  return {
    at,
    sessionId,
    costUsd: num(raw.cost_usd),
    fiveHour: readWindow(limits.five_hour, nowSec),
    sevenDay: readWindow(limits.seven_day, nowSec),
  };
}

/** Global spend: every session's final cost, summed. No window boundaries involved, so no guessing. */
function totalSpend(records: StatuslineRecord[]): PlanLimits["spend"] {
  const priced = records.filter((r) => r.costUsd !== null);
  if (priced.length === 0) return null;
  return {
    totalUsd: priced.reduce((sum, r) => sum + (r.costUsd ?? 0), 0),
    sessions: priced.length,
    since: new Date(Math.min(...priced.map((r) => r.at)) * 1000).toISOString(),
  };
}

export function mergeLimits(records: StatuslineRecord[]): PlanLimits {
  const sorted = [...records].sort((a, b) => b.at - a.at);
  const fiveHour = sorted.find((r) => r.fiveHour)?.fiveHour ?? null;
  const sevenDay = sorted.find((r) => r.sevenDay)?.sevenDay ?? null;
  const newestWithData = sorted.find((r) => r.fiveHour || r.sevenDay);
  return {
    fiveHour,
    sevenDay,
    spend: totalSpend(records),
    updatedAt: newestWithData ? new Date(newestWithData.at * 1000).toISOString() : null,
  };
}

export async function readStatuslineRecords(dir: string): Promise<StatuslineRecord[]> {
  let files: string[];
  try {
    files = (await readdir(dir)).filter((f) => f.endsWith(".json"));
  } catch {
    return [];
  }
  const nowSec = Date.now() / 1000;
  const records = await Promise.all(
    files.map(async (f) => {
      try {
        return parseStatuslineRecord(JSON.parse(await readFile(join(dir, f), "utf8")), nowSec);
      } catch {
        return null;
      }
    }),
  );
  return records.filter((r): r is StatuslineRecord => r !== null);
}
