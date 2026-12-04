import type { Hono } from "hono";
import type { UpgradeWebSocket } from "hono/ws";
import { TERMINAL_GUARD, checkTerminalUpgrade } from "./guard.ts";
import { initialSize, parseClientMessage, type PtyLike, type TerminalManager } from "./manager.ts";

/** WebSocket close codes the UI understands (4000–4999 are free for applications). */
export const TERMINAL_CLOSE = { EXITED: 1000, LIMIT: 4001, SPAWN_FAILED: 4002 } as const;

export interface TerminalDeps {
  manager: TerminalManager;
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
  app.get(
    "/api/terminal",
    async (c, next) => {
      const guard = checkTerminalUpgrade(c.req.header("host"), c.req.header("origin"), deps.port, deps.origins);
      if (guard !== TERMINAL_GUARD.OK) {
        deps.audit("terminal_open", null, `refused:${guard}`);
        return c.text("Forbidden", 403);
      }
      await next();
    },
    upgradeWebSocket((c) => {
      const size = initialSize(c.req.query("cols"), c.req.query("rows"));
      const fresh = c.req.query("fresh") === "1";
      let pty: PtyLike | null = null;
      return {
        onOpen(_event, ws) {
          try {
            pty = deps.manager.open(size.cols, size.rows, { fresh });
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
