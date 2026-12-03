import { execFile } from "node:child_process";
import { ACTIVITY, type Activity, type SessionView } from "@hive/contracts";

export interface DesktopNotification {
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
      return { title, subtitle: "Needs your approval", message: next.approvals[0]?.headline ?? next.attention?.message ?? where, urgent: true };
    case ACTIVITY.WAITING_INPUT:
      return { title, subtitle: "Waiting for your answer", message: next.attention?.message ?? where, urgent: true };
    case ACTIVITY.FINISHED:
      return { title, subtitle: "Finished its turn", message: where, urgent: false };
    case ACTIVITY.OFFLINE:
      return { title, subtitle: "Session closed", message: where, urgent: false };
    default:
      return null;
  }
}

/** A watched session that vanished (claude exited and its session file is gone). */
export function endedNotification(prev: SessionView): DesktopNotification {
  return { title: `Hive · ${prev.name}`, subtitle: "Session ended", message: prev.git.repoName, urgent: false };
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

/** Native macOS notification. Text goes as argv, never inside the script. */
export function showNotification(n: DesktopNotification): void {
  execFile("osascript", ["-e", SCRIPT, n.message.slice(0, 200), n.title, n.subtitle, n.urgent ? "Glass" : "Pop"], { timeout: 5000 }, () => {});
}
