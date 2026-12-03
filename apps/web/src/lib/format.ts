import type { TokenUsage } from "@hive/contracts";

export function totalTokens(u: TokenUsage): number {
  return u.input + u.output + u.cacheRead + u.cacheWrite5m + u.cacheWrite1h;
}

export function compact(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(n >= 10_000_000 ? 0 : 1)}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(n >= 10_000 ? 0 : 1)}K`;
  return String(n);
}

export function usd(n: number | null): string {
  if (n === null) return "—";
  if (n > 0 && n < 0.01) return "<$0.01";
  return n >= 100 ? `$${n.toFixed(0)}` : `$${n.toFixed(2)}`;
}

function span(ms: number): string {
  const min = Math.max(0, Math.round(ms / 60_000));
  if (min < 1) return "less than 1 min";
  if (min < 60) return `${min} min`;
  const h = Math.floor(min / 60);
  const m = min % 60;
  if (h < 24) return m ? `${h} h ${m} min` : `${h} h`;
  const d = Math.floor(h / 24);
  return `${d} d ${h % 24} h`;
}

export function ago(iso: string | null, now: number): string {
  if (!iso) return "—";
  const ms = now - Date.parse(iso);
  return ms < 45_000 ? "just now" : `${span(ms)} ago`;
}

export function since(iso: string, now: number): string {
  return span(now - Date.parse(iso));
}

export function resetsIn(epochSec: number, now: number): string {
  const at = new Date(epochSec * 1000);
  const time = at.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" });
  const sameDay = at.toDateString() === new Date(now).toDateString();
  const when = sameDay ? time : `${at.toLocaleDateString("en-US", { weekday: "short", day: "numeric" })} ${time}`;
  return `Resets in ${span(epochSec * 1000 - now)} · ${when}`;
}

export function clock(iso: string | null): string {
  if (!iso) return "";
  return new Date(iso).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" });
}

export function shortPath(path: string): string {
  return path.replace(/^\/Users\/[^/]+/, "~");
}
