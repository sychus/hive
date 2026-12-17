import type { NotificationEvent } from "@hive/contracts";

export const canNotify = () => "Notification" in window && "serviceWorker" in navigator;

export async function registerServiceWorker(): Promise<void> {
  if (!canNotify()) return;
  try {
    await navigator.serviceWorker.register("/sw.js");
  } catch {
    // Without a worker there are no notifications from the page; the system notifier covers it.
  }
}

/**
 * Shown through the service worker so the click can focus Hive on that session.
 * No `icon`: on macOS it renders as a content image on the right; the app's own icon already
 * identifies the sender when Hive is installed.
 */
export async function showDesktopNotification(n: NotificationEvent): Promise<void> {
  const registration = await navigator.serviceWorker.ready;
  await registration.showNotification(n.title, {
    body: `${n.subtitle}\n${n.message}`.slice(0, 220),
    tag: `hive-${n.sessionId}`, // a new one for the same session replaces the old, in every tab
    data: { sessionId: n.sessionId },
    silent: !n.urgent,
    requireInteraction: false,
  });
}
