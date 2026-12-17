import { useEffect, useRef, useState } from "react";
import type { NotificationEvent, Snapshot } from "@hive/contracts";

const CONNECTION = {
  CONNECTING: "connecting",
  LIVE: "live",
  DOWN: "down",
} as const;
export type Connection = (typeof CONNECTION)[keyof typeof CONNECTION];

/**
 * The server pings every 5 s. This long without ANY message means the stream is dead.
 * Needed because the Vite proxy keeps the browser side open when the server dies:
 * no error event ever fires, the page just stops receiving.
 */
const STALE_MS = 12_000;
// A local server restarts in ~2 s: retry fast, cap low.
const MAX_BACKOFF_MS = 3_000;

/**
 * Subscribes to the server's SSE stream and keeps it alive.
 *
 * EventSource only auto-reconnects after a network drop. If a reconnect attempt gets a
 * non-200 answer (e.g. the Vite proxy's 502 while the server restarts) it closes FOREVER
 * and the UI silently freezes on old data. So reconnection is handled here: on a closed
 * source, with backoff, and by a watchdog when nothing arrives for too long.
 */
export function useSnapshot(options: { notify: boolean; onNotification: (n: NotificationEvent) => void }) {
  // A ref: a new callback identity must not tear the stream down and reconnect.
  const onNotification = useRef(options.onNotification);
  onNotification.current = options.onNotification;
  const { notify } = options;
  const [snapshot, setSnapshot] = useState<Snapshot | null>(null);
  const [connection, setConnection] = useState<Connection>(CONNECTION.CONNECTING);

  useEffect(() => {
    let source: EventSource | null = null;
    let retryTimer: ReturnType<typeof setTimeout> | null = null;
    let attempt = 0;
    let lastMessageAt = Date.now();
    let disposed = false;

    const alive = () => {
      lastMessageAt = Date.now();
      attempt = 0;
      setConnection(CONNECTION.LIVE);
    };

    const scheduleReconnect = () => {
      if (disposed || retryTimer) return;
      const delay = Math.min(MAX_BACKOFF_MS, 500 * 2 ** attempt);
      attempt += 1;
      retryTimer = setTimeout(() => {
        retryTimer = null;
        connect();
      }, delay);
    };

    const connect = () => {
      source?.close();
      lastMessageAt = Date.now();
      const es = new EventSource(notify ? "/api/stream?notify=1" : "/api/stream");
      source = es;
      es.addEventListener("snapshot", (e) => {
        setSnapshot(JSON.parse((e as MessageEvent<string>).data) as Snapshot);
        alive();
      });
      es.addEventListener("notification", (e) => {
        onNotification.current(JSON.parse((e as MessageEvent<string>).data) as NotificationEvent);
        alive();
      });
      es.addEventListener("ping", alive);
      es.onerror = () => {
        setConnection(CONNECTION.DOWN);
        // CLOSED = the browser gave up for good; CONNECTING = it is retrying on its own.
        if (es.readyState === EventSource.CLOSED) scheduleReconnect();
      };
    };

    const watchdog = setInterval(() => {
      if (Date.now() - lastMessageAt > STALE_MS) {
        setConnection(CONNECTION.DOWN);
        scheduleReconnect();
      }
    }, 2_000);

    // Coming back to the tab: don't wait for the watchdog.
    const onVisible = () => {
      if (document.visibilityState === "visible" && Date.now() - lastMessageAt > STALE_MS) connect();
    };
    document.addEventListener("visibilitychange", onVisible);

    connect();
    return () => {
      disposed = true;
      source?.close();
      if (retryTimer) clearTimeout(retryTimer);
      clearInterval(watchdog);
      document.removeEventListener("visibilitychange", onVisible);
    };
    // Granting permission changes what the server routes to this page: reconnect to say so.
  }, [notify]);

  return { snapshot, connection };
}

/** Re-renders every `ms` so relative times ("4 min ago") stay fresh between snapshots. */
export function useNow(ms = 15_000): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), ms);
    return () => clearInterval(id);
  }, [ms]);
  return now;
}
