import { serve } from "@hono/node-server";
import { allowedOrigins } from "./actions/guard.ts";
import { itermAdapter } from "./actions/iterm.ts";
import { ActionService } from "./actions/service.ts";
import { AckStore } from "./actions/store.ts";
import { config } from "./config.ts";
import { createApp } from "./http/app.ts";
import { DemoSource, demoActions } from "./demo/demo.ts";
import { SnapshotService } from "./snapshot/service.ts";

/** HIVE_DEMO=1 serves invented sessions and never touches a terminal (see demo/demo.ts). */
const demo = process.env.HIVE_DEMO === "1";

function real() {
  const acks = new AckStore(config.paths.acksFile);
  const service = new SnapshotService(acks);
  const actions = new ActionService({
    adapter: itermAdapter,
    acks,
    freshDialog: (id) => service.freshDialog(id),
    refresh: () => service.refreshSoon(),
  });
  return { service, actions };
}

const { service, actions } = demo ? { service: new DemoSource(), actions: demoActions } : real();
service.start();

const app = createApp(service, config.port, actions, allowedOrigins(config.webPort, config.port));

// Explicit hostname: Node's default would listen on every interface.
serve({ fetch: app.fetch, hostname: config.host, port: config.port }, (info) => {
  console.log(`[hive] ${demo ? "DEMO " : ""}server on http://${info.address}:${info.port}`);
});

const shutdown = () => {
  service.stop();
  process.exit(0);
};
process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
