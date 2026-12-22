import { useState } from "react";
import type { SessionView } from "@hive/contracts";
import { DeleteSessionDialog } from "./components/DeleteSessionDialog";
import { DetailRail } from "./components/DetailRail";
import { SessionDetail } from "./components/SessionDetail";
import { FILTER, SessionList, type Filter } from "./components/SessionList";
import { TerminalView } from "./components/TerminalView";
import { TopBar, VIEW, type View } from "./components/TopBar";
import { useDesktopNotifications } from "./hooks/useDesktopNotifications";
import { useNow, useSnapshot } from "./hooks/useSnapshot";
import { showDesktopNotification } from "./lib/desktopNotify";
import { isCritical, needsYou } from "./lib/status";

/** Container: owns data and UI state; every component below it only renders props. */
export function App() {
  const [selectedId, setSelectedId] = useState<string | null>(() => new URLSearchParams(window.location.search).get("session"));
  const notifications = useDesktopNotifications(setSelectedId);
  const { snapshot, connection } = useSnapshot({
    notify: notifications.permission === "granted",
    onNotification: (n) => void showDesktopNotification(n),
  });
  const now = useNow();
  const [view, setView] = useState<View>(VIEW.SESSIONS);
  // The shell mounts on the first visit to Terminal and then stays alive (hidden) while you
  // look at sessions: switching tabs must not hang it up.
  const [terminalOpened, setTerminalOpened] = useState(false);
  const showView = (v: View) => {
    if (v === VIEW.TERMINAL) setTerminalOpened(true);
    setView(v);
  };
  const [filter, setFilter] = useState<Filter>(FILTER.ALL);
  const [deleting, setDeleting] = useState<SessionView | null>(null);
  const [toast, setToast] = useState<string | null>(null);

  const sessions = snapshot?.sessions ?? [];
  // Default selection: whoever is waiting on you, else the first live session.
  const fallback = sessions.find(isCritical) ?? sessions.find(needsYou) ?? sessions.find((s) => s.online) ?? sessions[0];
  const selected = sessions.find((s) => s.sessionId === selectedId) ?? fallback ?? null;

  return (
    <div className="flex h-full flex-col">
      <TopBar
        snapshot={snapshot}
        connection={connection}
        view={view}
        onView={showView}
        onEnableNotifications={notifications.permission === "default" ? () => void notifications.request() : null}
      />

      {!snapshot ? (
        <div className="flex flex-1 items-center justify-center text-sm text-zinc-500">
          {connection === "down" ? "Can't reach the local server. Is `pnpm start` running?" : "Connecting to the local server…"}
        </div>
      ) : (
        <>
          {terminalOpened ? (
            <div className={view === VIEW.TERMINAL ? "flex min-h-0 min-w-0 flex-1" : "hidden"}>
              <TerminalView
                events={snapshot.events}
                hooks={snapshot.integrations.hooks}
                terminal={snapshot.integrations.terminal}
                persistent={snapshot.integrations.terminalPersistent}
                tabs={snapshot.terminalTabs}
                visible={view === VIEW.TERMINAL}
              />
            </div>
          ) : null}
          <div className={view === VIEW.SESSIONS ? "flex min-h-0 flex-1" : "hidden"}>
          <SessionList
            sessions={sessions}
            selectedId={selected?.sessionId ?? null}
            onSelect={setSelectedId}
            onDelete={setDeleting}
            filter={filter}
            onFilter={setFilter}
            limits={snapshot.limits}
            integrations={snapshot.integrations}
            now={now}
          />
          {selected ? (
            <>
              <SessionDetail s={selected} now={now} />
              <DetailRail s={selected} now={now} onDelete={() => setDeleting(selected)} />
            </>
          ) : (
            <div className="flex flex-1 items-center justify-center text-sm text-zinc-500">No Claude Code sessions are running.</div>
          )}
          </div>
        </>
      )}
      {deleting ? (
        <DeleteSessionDialog
          session={deleting}
          onClose={(message) => {
            setDeleting(null);
            if (message) {
              setToast(message);
              setTimeout(() => setToast(null), 6000);
            }
          }}
        />
      ) : null}
      {toast ? (
        <div role="status" className="fixed right-6 bottom-6 rounded-xl border border-white/10 bg-zinc-900 px-4 py-3 text-[13px] text-zinc-100 shadow-2xl">
          {toast}
        </div>
      ) : null}
    </div>
  );
}
