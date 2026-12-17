import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { ACTIVITY, type Activity, type SessionView } from "@hive/contracts";

export interface DesktopNotification {
  /** Groups notifications per session: a new one replaces the previous one. */
  sessionId: string;
  title: string;
  subtitle: string;
  message: string;
  /** Louder sound when the session is waiting on you. */
  urgent: boolean;
}

/**
 * Pure: what to tell the human when a watched session moves from `prev` to `next`.
 * Only transitions INTO a state notify, so a session sitting in a state stays quiet.
 */
export function notificationFor(prev: Activity, next: SessionView): DesktopNotification | null {
  if (prev === next.activity) return null;
  const title = `Hive · ${next.name}`;
  const where = next.git.branch ? `${next.git.repoName} · ${next.git.branch}` : next.git.repoName;
  switch (next.activity) {
    case ACTIVITY.WAITING_PERMISSION:
      return { sessionId: next.sessionId, title, subtitle: "Needs your approval", message: next.approvals[0]?.headline ?? next.attention?.message ?? where, urgent: true };
    case ACTIVITY.WAITING_INPUT:
      return { sessionId: next.sessionId, title, subtitle: "Waiting for your answer", message: next.attention?.message ?? where, urgent: true };
    case ACTIVITY.STALLED:
      return { sessionId: next.sessionId, title, subtitle: "No progress for 20+ min", message: where, urgent: true };
    case ACTIVITY.FINISHED:
      return { sessionId: next.sessionId, title, subtitle: "Finished its turn", message: where, urgent: false };
    case ACTIVITY.OFFLINE:
      return { sessionId: next.sessionId, title, subtitle: "Session closed", message: where, urgent: false };
    default:
      return null;
  }
}

/** A watched session that vanished (claude exited and its session file is gone). */
export function endedNotification(prev: SessionView): DesktopNotification {
  return { sessionId: prev.sessionId, title: `Hive · ${prev.name}`, subtitle: "Session ended", message: prev.git.repoName, urgent: false };
}

/**
 * Pure: all notifications for one snapshot step. `prev` null means first build: say nothing,
 * so starting the server never replays old states. `hiddenNow` = deleted on purpose from Hive.
 */
export function transitionNotifications(
  prev: Map<string, SessionView> | null,
  next: SessionView[],
  hiddenNow: (s: SessionView) => boolean,
): DesktopNotification[] {
  if (!prev) return [];
  const out: DesktopNotification[] = [];
  const nextIds = new Set(next.map((s) => s.sessionId));
  for (const s of next) {
    const before = prev.get(s.sessionId);
    if (!s.notify || !before) continue;
    const n = notificationFor(before.activity, s);
    if (n) out.push(n);
  }
  for (const [id, before] of prev) {
    if (!nextIds.has(id) && before.notify && !hiddenNow(before)) out.push(endedNotification(before));
  }
  return out;
}

const SCRIPT = `
on run argv
  display notification (item 1 of argv) with title (item 2 of argv) subtitle (item 3 of argv) sound name (item 4 of argv)
end run
`;

/**
 * terminal-notifier is preferred: it is a real app that macOS asks permission for, and a click
 * opens Hive on that session. osascript is the fallback; on recent macOS its notifications
 * launched from a terminal are often dropped silently.
 */
const NOTIFIER_PATHS = ["/opt/homebrew/bin/terminal-notifier", "/usr/local/bin/terminal-notifier"];
export const notifierPath = (): string | null => NOTIFIER_PATHS.find((p) => existsSync(p)) ?? null;

/** Pure: terminal-notifier argv. Every value is its own argument, never parsed by a shell. */
export function notifierArgs(n: DesktopNotification, openUrl: string): string[] {
  return [
    "-title", n.title,
    "-subtitle", n.subtitle,
    "-message", n.message.slice(0, 200),
    "-sound", n.urgent ? "Glass" : "Pop",
    "-group", `hive-${n.sessionId}`,
    "-open", openUrl,
  ];
}

export function showNotification(n: DesktopNotification, openUrl: string): void {
  const notifier = notifierPath();
  if (notifier) {
    execFile(notifier, notifierArgs(n, openUrl), { timeout: 5000 }, () => {});
    return;
  }
  execFile("osascript", ["-e", SCRIPT, n.message.slice(0, 200), n.title, n.subtitle, n.urgent ? "Glass" : "Pop"], { timeout: 5000 }, () => {});
}

/**
 * Pure routing: a page that can show notifications (permission granted) gets them over the
 * stream and looks like Hive; with none connected the macOS notifier is the fallback, so a closed
 * browser never means a lost alert. Exactly one route per notification: never both.
 */
export function routeNotification(
  n: DesktopNotification,
  sinks: ReadonlySet<(n: DesktopNotification) => void>,
  fallback: (n: DesktopNotification) => void,
): "page" | "system" {
  if (sinks.size === 0) {
    fallback(n);
    return "system";
  }
  for (const sink of sinks) sink(n);
  return "page";
}
