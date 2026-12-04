import type { Context, Hono, Next } from "hono";
import type { UpgradeWebSocket } from "hono/ws";
import { TERMINAL_GUARD, checkTerminalUpgrade } from "./guard.ts";
import { initialSize, parseClientMessage, type PtyLike, type TerminalManager } from "./manager.ts";
import { DEFAULT_TAB, isTabId } from "./tmux.ts";

/** WebSocket close codes the UI understands (4000–4999 are free for applications). */
export const TERMINAL_CLOSE = { EXITED: 1000, LIMIT: 4001, SPAWN_FAILED: 4002 } as const;

/** Tab operations, present only with the tmux backend (tests inject fakes). */
export interface TabOps {
  create(): string;
  close(tab: string): void;
}

export interface TerminalDeps {
  manager: TerminalManager;
  tabs?: TabOps;
  port: number;
  origins: Set<string>;
  audit: (action: string, pid: number | null, result: string) => void;
}

/**
 * GET /api/terminal: a WebSocket bridged to the terminal (Hive's tmux session, or a login
 * shell). `?fresh=1` ends what runs there first ("Restart shell"). Not registered at all in
 * demo mode. The guard runs before the upgrade, so a refused request never gets a socket.
 */
export function mountTerminal(app: Hono, upgradeWebSocket: UpgradeWebSocket, deps: TerminalDeps): void {
  // Opening or closing a tab starts or ends shells: the same strict guard as the WebSocket
  // (loopback Host, our own Origin), on top of the app-wide JSON + Origin rule for writes.
  const strict = (action: string) => async (c: Context, next: Next) => {
    const guard = checkTerminalUpgrade(c.req.header("host"), c.req.header("origin"), deps.port, deps.origins);
    if (guard !== TERMINAL_GUARD.OK) {
      deps.audit(action, null, `refused:${guard}`);
      return c.text("Forbidden", 403);
    }
    await next();
  };

  const tabs = deps.tabs;
  if (tabs) {
    app.post("/api/terminal/tabs", strict("terminal_tab_new"), (c) => {
      try {
        const id = tabs.create();
        deps.audit("terminal_tab_new", null, id);
        return c.json({ ok: true, id });
      } catch {
        deps.audit("terminal_tab_new", null, "failed");
        return c.json({ ok: false }, 502);
      }
    });
    app.post("/api/terminal/tabs/:id/close", strict("terminal_tab_close"), (c) => {
      const id = c.req.param("id");
      if (!isTabId(id)) return c.json({ ok: false }, 400);
      tabs.close(id);
      deps.audit("terminal_tab_close", null, id);
      return c.json({ ok: true });
    });
  }

  app.get(
    "/api/terminal",
    strict("terminal_open"),
    upgradeWebSocket((c) => {
      const size = initialSize(c.req.query("cols"), c.req.query("rows"));
      const fresh = c.req.query("fresh") === "1";
      const requested = c.req.query("tab");
      const tab = isTabId(requested) ? requested : DEFAULT_TAB;
      let pty: PtyLike | null = null;
      return {
        onOpen(_event, ws) {
          try {
            pty = deps.manager.open(size.cols, size.rows, { fresh, tab });
          } catch {
            deps.audit("terminal_open", null, "spawn_failed");
            ws.close(TERMINAL_CLOSE.SPAWN_FAILED, "spawn_failed");
            return;
          }
          if (!pty) {
            deps.audit("terminal_open", null, "limit");
            ws.close(TERMINAL_CLOSE.LIMIT, "limit");
            return;
          }
          const shell = pty;
          deps.audit("terminal_open", shell.pid, fresh ? "restarted" : "opened");
          shell.onData((data) => {
            if (ws.readyState === 1) ws.send(data);
          });
          shell.onExit(({ exitCode }) => {
            if (pty !== shell) return;
            pty = null;
            deps.audit("terminal_close", shell.pid, `exited:${exitCode}`);
            if (ws.readyState === 1) ws.close(TERMINAL_CLOSE.EXITED, `exit:${exitCode}`);
          });
        },
        onMessage(event) {
          const msg = parseClientMessage(event.data);
          if (!pty || !msg) return;
          if (msg.type === "input") pty.write(msg.data);
          else pty.resize(msg.cols, msg.rows);
        },
        onClose() {
          if (!pty) return;
          const shell = pty;
          pty = null;
          deps.manager.close(shell);
          deps.audit("terminal_close", shell.pid, "hung_up");
        },
      };
    }),
  );
}
