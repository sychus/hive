import { randomBytes } from "node:crypto";
import { serve } from "@hono/node-server";
import { createNodeWebSocket } from "@hono/node-ws";
import { allowedOrigins } from "./actions/guard.ts";
import { writeHookAuth } from "./approvals/auth.ts";
import { ApprovalStore } from "./approvals/store.ts";
import { itermAdapter } from "./actions/iterm.ts";
import { routedAdapter, tmuxAdapter } from "./actions/tmux-send.ts";
import { ActionService } from "./actions/service.ts";
import { AckStore, HiddenStore, TicketStore, WatchStore, audit } from "./actions/store.ts";
import { config } from "./config.ts";
import { createApp } from "./http/app.ts";
import { DemoSource, demoActions } from "./demo/demo.ts";
import { SnapshotService } from "./snapshot/service.ts";
import { TerminalManager } from "./terminal/manager.ts";
import { nodePtySpawn, resolveBackend } from "./terminal/pty.ts";
import { createTab, killSession } from "./terminal/tmux.ts";
import { homedir } from "node:os";
import { mountTerminal } from "./terminal/route.ts";

/** HIVE_DEMO=1 serves invented sessions and never touches a terminal (see demo/demo.ts). */
const demo = process.env.HIVE_DEMO === "1";

function real() {
  const acks = new AckStore(config.paths.acksFile);
  const hidden = new HiddenStore(config.paths.hiddenFile);
  const watched = new WatchStore(config.paths.watchedFile);
  const tickets = new TicketStore(config.paths.ticketsFile);
  let refresh = () => {};
  let resolved: (sessionId: string, agentId: string | null, at: string) => void = () => {};
  const approvals = new ApprovalStore(
    () => refresh(),
    (sessionId, agentId, at) => resolved(sessionId, agentId, at),
  );
  const service = new SnapshotService(acks, approvals, hidden, watched, tickets);
  refresh = () => service.refreshSoon();
  resolved = (sessionId, agentId, at) => service.markResolved(sessionId, agentId, at);
  const actions = new ActionService({
    // Sessions started in Hive's own terminal live in its tmux, not in an iTerm2 tab.
    adapter: routedAdapter(tmuxAdapter(config.terminal.tmuxSocket), itermAdapter),
    acks,
    hidden,
    watched,
    tickets,
    approvals,
    freshDialog: (id) => service.freshDialog(id),
    refresh: () => service.refreshSoon(),
  });
  return { service, actions };
}

const { service, actions } = demo ? { service: new DemoSource(), actions: demoActions } : real();
service.start();

// A fresh token on every start; the demo has no hook channel at all.
const hookToken = demo ? null : randomBytes(32).toString("hex");
const origins = allowedOrigins(config.webPort, config.port);
const app = createApp(service, config.port, actions, origins, hookToken);

// The embedded terminal is a real shell, so the demo never gets one.
const backend = demo ? null : resolveBackend();
const terminals = backend ? new TerminalManager(nodePtySpawn(backend)) : null;
if ("setTerminalPersistent" in service) service.setTerminalPersistent(backend === "tmux");
if (backend) console.log(`[hive] terminal: ${backend === "tmux" ? `tmux (socket "${config.terminal.tmuxSocket}")` : "login shell (no tmux 3.2+ found)"}`);
const ws = createNodeWebSocket({ app });
if (terminals) {
  const target = { socket: config.terminal.tmuxSocket, conf: config.terminal.tmuxConf };
  mountTerminal(app, ws.upgradeWebSocket, {
    manager: terminals,
    tabs: backend === "tmux" ? { create: () => createTab(target, homedir()), close: (tab) => killSession(target, tab) } : undefined,
    port: config.port,
    origins,
    audit: (action, pid, result) =>
      void audit(config.paths.auditFile, { action, sessionId: pid ? `pty:${pid}` : "pty", result }).catch(() => {}),
  });
}

// Explicit hostname: Node's default would listen on every interface.
const server = serve({ fetch: app.fetch, hostname: config.host, port: config.port }, (info) => {
  console.log(`[hive] ${demo ? "DEMO " : ""}server on http://${info.address}:${info.port}`);
  // Only a server that actually got the port publishes its token. Writing it before listening
  // let a second instance (port already taken) overwrite the token of the live one, and die.
  if (hookToken) void writeHookAuth(config.paths.hookAuthFile, config.port, hookToken);
});
ws.injectWebSocket(server as unknown as Parameters<typeof ws.injectWebSocket>[0]);
// Node cuts any request after 300 s by default (requestTimeout). The approval hook long-polls
// for up to approvalWaitMs, so the server must allow longer than that or the wait dies at 5 min.
const http = server as unknown as { requestTimeout: number; headersTimeout: number };
http.requestTimeout = config.approvalWaitMs + 30_000;
server.on("error", (error) => {
  console.error(`[hive] can't listen on ${config.host}:${config.port}:`, (error as Error).message);
  process.exit(1);
});

const shutdown = () => {
  terminals?.closeAll();
  service.stop();
  process.exit(0);
};
process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
