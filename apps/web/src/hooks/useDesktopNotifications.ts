import { useEffect, useState } from "react";
import { canNotify, registerServiceWorker } from "../lib/desktopNotify";

type Permission = NotificationPermission | "unsupported";

/** Notification permission plus the click-through from the service worker to a session. */
export function useDesktopNotifications(onOpenSession: (sessionId: string) => void) {
  const [permission, setPermission] = useState<Permission>(() => (canNotify() ? Notification.permission : "unsupported"));

  useEffect(() => {
    void registerServiceWorker();
    if (!canNotify()) return;
    const onMessage = (e: MessageEvent) => {
      if (e.data?.type === "hive:open-session" && typeof e.data.sessionId === "string") onOpenSession(e.data.sessionId);
    };
    navigator.serviceWorker.addEventListener("message", onMessage);
    return () => navigator.serviceWorker.removeEventListener("message", onMessage);
  }, [onOpenSession]);

  // Must run from a click: browsers ignore permission prompts that nobody asked for.
  const request = async () => {
    if (!canNotify()) return;
    setPermission(await Notification.requestPermission());
  };

  return { permission, request };
}
