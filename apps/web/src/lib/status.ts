import { ACTIVITY, type Activity, type SessionView } from "@hive/contracts";

interface ActivityStyle {
  label: string;
  /** Plain-language state for the detail panel. */
  detail: string;
  dot: string;
  text: string;
  chip: string;
  needsYou: boolean;
  /** Blocked until you decide: red, and listed before the rest of "Need you". */
  critical?: boolean;
}

export const ACTIVITY_STYLE: Record<Activity, ActivityStyle> = {
  [ACTIVITY.WORKING]: {
    label: "Working",
    detail: "Working",
    dot: "bg-working animate-ring-working",
    text: "text-sky-300",
    chip: "bg-sky-400/12 text-sky-300",
    needsYou: false,
  },
  [ACTIVITY.IDLE]: {
    label: "Idle",
    detail: "Idle · waiting for a task",
    dot: "bg-zinc-400",
    text: "text-zinc-300",
    chip: "bg-white/6 text-zinc-300",
    needsYou: false,
  },
  [ACTIVITY.WAITING_PERMISSION]: {
    label: "Needs your approval",
    detail: "Waiting for your approval",
    dot: "bg-critical animate-ring-critical",
    text: "text-red-300",
    chip: "bg-red-400/12 text-red-300",
    needsYou: true,
    critical: true,
  },
  [ACTIVITY.WAITING_INPUT]: {
    label: "Waiting for your answer",
    detail: "Waiting for your answer",
    dot: "bg-attention animate-ring-attention",
    text: "text-amber-300",
    chip: "bg-amber-400/12 text-amber-300",
    needsYou: true,
  },
  // Busy with nothing written for a while: possibly hung. Visible, but it isn't asking you anything.
  [ACTIVITY.STALLED]: {
    label: "No progress lately",
    detail: "Busy, but nothing new for 20+ min · check its terminal",
    dot: "bg-orange-400",
    text: "text-orange-300",
    chip: "bg-orange-400/12 text-orange-300",
    needsYou: false,
  },
  [ACTIVITY.FINISHED]: {
    label: "Finished its turn",
    detail: "Finished its turn",
    dot: "bg-done",
    text: "text-emerald-300",
    chip: "bg-emerald-400/12 text-emerald-300",
    needsYou: false,
  },
  [ACTIVITY.NEEDS_CONFIRMATION]: {
    label: "Needs your confirmation",
    detail: "Waiting for your go-ahead",
    dot: "bg-critical animate-ring-critical",
    text: "text-red-300",
    chip: "bg-red-400/12 text-red-300",
    needsYou: true,
    critical: true,
  },
  // Claude asked and stopped: yours until you reply or mark it as reviewed.
  [ACTIVITY.NEEDS_REPLY]: {
    label: "Needs your reply",
    detail: "Waiting for your reply or confirmation",
    dot: "bg-attention animate-ring-attention",
    text: "text-amber-300",
    chip: "bg-amber-400/12 text-amber-300",
    needsYou: true,
  },
  [ACTIVITY.OFFLINE]: {
    label: "Closed",
    detail: "—",
    dot: "border-[1.5px] border-offline bg-transparent",
    text: "text-zinc-400",
    chip: "bg-white/4 text-zinc-400",
    needsYou: false,
  },
};

interface PermissionStyle {
  short: string;
  long: string;
  chip: string;
}

const PERMISSION_STYLE: Record<string, PermissionStyle> = {
  auto: { short: "AUTO", long: "Auto", chip: "bg-violet-400/12 text-violet-300" },
  plan: { short: "PLAN", long: "Plan (read-only)", chip: "bg-pink-400/12 text-pink-300" },
  default: { short: "ASKS", long: "Default (asks for permission)", chip: "bg-white/6 text-zinc-300" },
  acceptEdits: { short: "ACCEPT EDITS", long: "Accepts edits", chip: "bg-teal-400/12 text-teal-300" },
  bypassPermissions: { short: "BYPASS", long: "Bypass permissions", chip: "bg-red-400/15 text-red-300" },
};

export function permissionStyle(mode: string | null): PermissionStyle {
  if (!mode) return { short: "MODE ?", long: "Unknown", chip: "bg-white/4 text-zinc-400" };
  return PERMISSION_STYLE[mode] ?? { short: mode.toUpperCase(), long: mode, chip: "bg-white/6 text-zinc-300" };
}

export const needsYou = (s: SessionView) => ACTIVITY_STYLE[s.activity].needsYou;
export const isCritical = (s: SessionView) => ACTIVITY_STYLE[s.activity].critical === true;
export const runningAgents = (s: SessionView) => s.agents.filter((a) => a.state === "running").length;

/** API-equivalent cost of the sessions running right now: what the top bar and the limits card both show. */
export function onlineCost(sessions: SessionView[]): { usd: number; partial: boolean; count: number } {
  const online = sessions.filter((s) => s.online);
  return { usd: online.reduce((n, s) => n + s.costUsd, 0), partial: online.some((s) => s.costPartial), count: online.length };
}
