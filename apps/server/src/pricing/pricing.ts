import type { TokenUsage } from "@hive/contracts";

/**
 * USD per million tokens. Source: the claude-api skill (models table cached 2026-11-03,
 * prompt-caching.md: 5m write = 1.25x input, 1h write = 2x input).
 * This is an ESTIMATE of API-equivalent cost: the user is on a subscription.
 */
interface Rate {
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite5m: number;
  cacheWrite1h: number;
}

const rate = (input: number, output: number, cacheRead: number): Rate => ({
  input,
  output,
  cacheRead,
  cacheWrite5m: input * 1.25,
  cacheWrite1h: input * 2,
});

// Cache-read rates stated by the skill: Fable 5.2 $0.20, Fable 5.1 $0.25, Fable 5 $1,
// Opus 5.5 $0.20, Sonnet 5.5 $0.10. The rest use the skill's generic ratio (~0.1x input).
const RATES: Record<string, Rate> = {
  "claude-fable-5-2": rate(8, 40, 0.2),
  "claude-fable-5-1": rate(10, 50, 0.25),
  "claude-fable-5": rate(10, 50, 1),
  "claude-opus-5-5": rate(4, 20, 0.2),
  "claude-opus-5": rate(5, 25, 0.5),
  "claude-opus-4-8": rate(5, 25, 0.5),
  "claude-opus-4-7": rate(5, 25, 0.5),
  "claude-opus-4-6": rate(5, 25, 0.5),
  "claude-sonnet-5-5": rate(2, 10, 0.1),
  "claude-sonnet-5": rate(2, 10, 0.2),
  "claude-sonnet-4-6": rate(3, 15, 0.3),
  "claude-haiku-5-5": rate(0.1, 0.5, 0.01),
  "claude-haiku-4-5": rate(1, 5, 0.1),
};

export function rateFor(model: string): Rate | null {
  // Transcripts may carry suffixes such as "[1m]"; match on the base id.
  const base = model.replace(/\[.*\]$/, "");
  return RATES[base] ?? null;
}

export const emptyUsage = (): TokenUsage => ({
  input: 0,
  output: 0,
  cacheRead: 0,
  cacheWrite5m: 0,
  cacheWrite1h: 0,
});

export function addUsage(a: TokenUsage, b: TokenUsage): TokenUsage {
  return {
    input: a.input + b.input,
    output: a.output + b.output,
    cacheRead: a.cacheRead + b.cacheRead,
    cacheWrite5m: a.cacheWrite5m + b.cacheWrite5m,
    cacheWrite1h: a.cacheWrite1h + b.cacheWrite1h,
  };
}

/** Null when the model has no known price: callers sum what they know and flag the total as partial. */
export function costOf(model: string, u: TokenUsage): number | null {
  const r = rateFor(model);
  if (!r) return null;
  return (
    (u.input * r.input +
      u.output * r.output +
      u.cacheRead * r.cacheRead +
      u.cacheWrite5m * r.cacheWrite5m +
      u.cacheWrite1h * r.cacheWrite1h) /
    1_000_000
  );
}

export const isZero = (u: TokenUsage) => u.input + u.output + u.cacheRead + u.cacheWrite5m + u.cacheWrite1h === 0;

/** A running cost that never turns a known amount into "unknown": it just marks itself partial. */
export interface CostTotal {
  usd: number;
  partial: boolean;
}

export const addCost = (total: CostTotal, usd: number | null): CostTotal =>
  usd === null ? { usd: total.usd, partial: true } : { usd: total.usd + usd, partial: total.partial };
