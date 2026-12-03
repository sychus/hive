import { Hono } from "hono";
import { streamSSE } from "hono/streaming";
import { REASON, type ActionResponse, type Snapshot } from "@hive/contracts";
import { GUARD, checkWrite } from "../actions/guard.ts";
import type { ActionResult } from "../actions/service.ts";
import type { SnapshotService } from "../snapshot/service.ts";

/** What the HTTP layer needs from the action service (lets tests inject a fake). */
export interface Actions {
  sendMessage(sessionId: string, text: unknown): Promise<ActionResult>;
  markReviewed(sessionId: string): Promise<ActionResult>;
}

const SESSION_ID = /^[A-Za-z0-9-]{8,64}$/;

/**
 * Only requests addressed to this machine by name are served. Blocks DNS rebinding:
 * a malicious page that resolves its own domain to 127.0.0.1 still sends its own Host.
 * No CORS headers are ever sent, so other origins can't read responses either.
 */
export function isAllowedHost(host: string | undefined, port: number): boolean {
  if (!host) return false;
  return host === `127.0.0.1:${port}` || host === `localhost:${port}`;
}

type SnapshotSource = Pick<SnapshotService, "current" | "build" | "subscribe">;

export function createApp(service: SnapshotSource, port: number, actions: Actions, origins: Set<string>): Hono {
  const app = new Hono();

  app.use("*", async (c, next) => {
    if (!isAllowedHost(c.req.header("host"), port)) return c.text("Forbidden host", 403);
    await next();
  });

  // Every non-GET request must come from our own UI (see actions/guard.ts).
  app.use("/api/*", async (c, next) => {
    if (c.req.method === "GET" || c.req.method === "HEAD") return next();
    const guard = checkWrite(c.req.header("origin"), c.req.header("content-type"), origins);
    if (guard === GUARD.NOT_JSON) return c.json({ ok: false, code: REASON.NOT_JSON } satisfies ActionResponse, 415);
    if (guard !== GUARD.OK) return c.json({ ok: false, code: REASON.FORBIDDEN_ORIGIN } satisfies ActionResponse, 403);
    await next();
  });

  const respond = (result: ActionResult): Response =>
    result.ok
      ? Response.json({ ok: true } satisfies ActionResponse)
      : Response.json({ ok: false, code: result.code } satisfies ActionResponse, { status: result.status });

  app.post("/api/sessions/:id/message", async (c) => {
    const id = c.req.param("id");
    if (!SESSION_ID.test(id)) return c.json({ ok: false, code: REASON.INVALID_SESSION } satisfies ActionResponse, 400);
    const body: unknown = await c.req.json().catch(() => null);
    const text = body && typeof body === "object" && "text" in body ? body.text : undefined;
    return respond(await actions.sendMessage(id, text));
  });

  app.post("/api/sessions/:id/reviewed", async (c) => {
    const id = c.req.param("id");
    if (!SESSION_ID.test(id)) return c.json({ ok: false, code: REASON.INVALID_SESSION } satisfies ActionResponse, 400);
    return respond(await actions.markReviewed(id));
  });

  app.get("/api/health", (c) => c.json({ ok: true }));

  app.get("/api/snapshot", async (c) => {
    const snap = service.current() ?? (await service.build());
    return c.json(snap);
  });

  app.get("/api/stream", (c) =>
    streamSSE(c, async (stream) => {
      const queue: Snapshot[] = [];
      let wake: (() => void) | null = null;
      const unsubscribe = service.subscribe((s) => {
        queue.push(s);
        wake?.();
      });
      stream.onAbort(() => {
        unsubscribe();
        wake?.();
      });

      while (!stream.aborted) {
        const next = queue.shift();
        if (next) {
          await stream.writeSSE({ event: "snapshot", data: JSON.stringify(next) });
          continue;
        }
        await new Promise<void>((resolve) => {
          wake = resolve;
          setTimeout(resolve, 5_000); // keep-alive: lets the UI detect a dead stream fast
        });
        wake = null;
        if (queue.length === 0 && !stream.aborted) await stream.writeSSE({ event: "ping", data: "" });
      }
    }),
  );

  return app;
}
