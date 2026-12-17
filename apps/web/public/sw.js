// Hive's service worker exists for one job: notifications that look like Hive's and a click that
// lands on the right session. No caching, no offline mode.
self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (e) => e.waitUntil(self.clients.claim()));

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const sessionId = event.notification.data?.sessionId;
  event.waitUntil(
    (async () => {
      const windows = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
      const open = windows[0];
      if (open) {
        await open.focus();
        open.postMessage({ type: "hive:open-session", sessionId });
      } else {
        await self.clients.openWindow(sessionId ? `/?session=${encodeURIComponent(sessionId)}` : "/");
      }
    })(),
  );
});
