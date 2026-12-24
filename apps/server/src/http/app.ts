import { Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import { streamSSE } from "hono/streaming";
import { REASON, type ActionResponse, type NotificationEvent, type Snapshot } from "@hive/contracts";
import { GUARD, checkWrite } from "../actions/guard.ts";
import { HOOK_GUARD, checkHookRequest } from "../approvals/auth.ts";
import { isObject, str } from "../shared/json.ts";
import type { ActionResult } from "../actions/service.ts";
import type { Verdict } from "../approvals/store.ts";
import type { SnapshotService } from "../snapshot/service.ts";

/** What the HTTP layer needs from the action service (lets tests inject a fake). */
export interface Actions {
  sendMessage(sessionId: string, text: unknown, attachments?: unknown): Promise<ActionResult>;
  markReviewed(sessionId: string): Promise<ActionResult>;
  waitForApproval(sessionId: string, toolName: string, input: unknown, signal: AbortSignal, agentId?: string | null): Promise<Verdict | null>;
  decideApproval(sessionId: string, approvalId: string, decision: unknown, answers?: unknown): Promise<ActionResult>;
  deleteSession(sessionId: string, confirmName: unknown): Promise<ActionResult>;
  setNotify(sessionId: string, enabled: unknown): Promise<ActionResult>;
  setTicket(sessionId: string, ticket: unknown): Promise<ActionResult>;
}

const SESSION_ID = /^[A-Za-z0-9-]{8,64}$/;
const AGENT_ID = /^[A-Za-z0-9-]{1,64}$/;

/**
 * Only requests addressed to this machine by name are served. Blocks DNS rebinding:
 * a malicious page that resolves its own domain to 127.0.0.1 still sends its own Host.
 * No CORS headers are ever sent, so other origins can't read responses either.
 */
export function isAllowedHost(host: string | undefined, port: number): boolean {
  if (!host) return false;
  return host === `127.0.0.1:${port}` || host === `localhost:${port}`;
}

type SnapshotSource = Pick<SnapshotService, "current" | "build" | "subscribe" | "refreshSoon" | "subscribeNotifications">;

export function createApp(
  service: SnapshotSource,
  port: number,
  actions: Actions,
  origins: Set<string>,
  hookToken: string | null,
): Hono {
  const app = new Hono();

  app.use("*", async (c, next) => {
    if (!isAllowedHost(c.req.header("host"), port)) return c.text("Forbidden host", 403);
    await next();
  });

  // The hook channel has its own guard: token required, browsers (any Origin) refused.
  app.use("/api/hook/*", async (c, next) => {
    if (!hookToken) return c.json({ ok: false }, 404);
    const guard = checkHookRequest(c.req.header("origin"), c.req.header("x-hive-token"), c.req.header("content-type"), hookToken);
    if (guard === HOOK_GUARD.BROWSER) return c.json({ ok: false }, 403);
    if (guard === HOOK_GUARD.BAD_TOKEN) return c.json({ ok: false }, 401);
    if (guard === HOOK_GUARD.NOT_JSON) return c.json({ ok: false }, 415);
    await next();
  });

  /** Long request: answers when the human clicks, the wait times out, or the hook goes away. */
  app.post("/api/hook/permission", async (c) => {
    const body: unknown = await c.req.json().catch(() => null);
    const sessionId = isObject(body) ? str(body.session_id) : null;
    const toolName = isObject(body) ? str(body.tool_name) : null;
    if (!sessionId || !SESSION_ID.test(sessionId) || !toolName) return c.json({ decision: null }, 400);
    const rawAgent = isObject(body) ? str(body.agent_id) : null;
    const agentId = rawAgent && AGENT_ID.test(rawAgent) ? rawAgent : null;
    const verdict = await actions.waitForApproval(sessionId, toolName, isObject(body) ? body.tool_input : null, c.req.raw.signal, agentId);
    return c.json(verdict ?? { decision: null });
  });

  // Every other non-GET request must come from our own UI (see actions/guard.ts).
  app.use("/api/*", async (c, next) => {
    if (c.req.method === "GET" || c.req.method === "HEAD") return next();
    if (c.req.path.startsWith("/api/hook/")) return next();
    const guard = checkWrite(c.req.header("origin"), c.req.header("content-type"), origins);
    if (guard === GUARD.NOT_JSON) return c.json({ ok: false, code: REASON.NOT_JSON } satisfies ActionResponse, 415);
    if (guard !== GUARD.OK) return c.json({ ok: false, code: REASON.FORBIDDEN_ORIGIN } satisfies ActionResponse, 403);
    await next();
  });

  const respond = (result: ActionResult): Response =>
    result.ok
      ? Response.json({ ok: true, deleted: result.deleted } satisfies ActionResponse)
      : Response.json({ ok: false, code: result.code } satisfies ActionResponse, { status: result.status });

  // Room for the allowed files as base64 (~4/3 of 20 MB) plus the text; anything bigger is cut off.
  const messageBodyLimit = bodyLimit({
    maxSize: 32 * 1024 * 1024,
    onError: (c) => c.json({ ok: false, code: REASON.ATTACHMENT_TOO_BIG } satisfies ActionResponse, 413),
  });

  app.post("/api/sessions/:id/message", messageBodyLimit, async (c) => {
    const id = c.req.param("id");
    if (!SESSION_ID.test(id)) return c.json({ ok: false, code: REASON.INVALID_SESSION } satisfies ActionResponse, 400);
    const body: unknown = await c.req.json().catch(() => null);
    const text = isObject(body) && "text" in body ? body.text : undefined;
    const attachments = isObject(body) ? body.attachments : undefined;
    return respond(await actions.sendMessage(id, text, attachments));
  });

  app.post("/api/sessions/:id/approvals/:approvalId", async (c) => {
    const id = c.req.param("id");
    const approvalId = c.req.param("approvalId");
    if (!SESSION_ID.test(id) || !SESSION_ID.test(approvalId)) {
      return c.json({ ok: false, code: REASON.INVALID_SESSION } satisfies ActionResponse, 400);
    }
    const body: unknown = await c.req.json().catch(() => null);
    return respond(await actions.decideApproval(id, approvalId, isObject(body) ? body.decision : undefined, isObject(body) ? body.answers : undefined));
  });

  app.post("/api/sessions/:id/delete", async (c) => {
    const id = c.req.param("id");
    if (!SESSION_ID.test(id)) return c.json({ ok: false, code: REASON.INVALID_SESSION } satisfies ActionResponse, 400);
    const body: unknown = await c.req.json().catch(() => null);
    return respond(await actions.deleteSession(id, isObject(body) ? body.confirmName : undefined));
  });

  app.post("/api/sessions/:id/notify", async (c) => {
    const id = c.req.param("id");
    if (!SESSION_ID.test(id)) return c.json({ ok: false, code: REASON.INVALID_SESSION } satisfies ActionResponse, 400);
    const body: unknown = await c.req.json().catch(() => null);
    return respond(await actions.setNotify(id, isObject(body) ? body.enabled : undefined));
  });

  app.post("/api/sessions/:id/ticket", async (c) => {
    const id = c.req.param("id");
    if (!SESSION_ID.test(id)) return c.json({ ok: false, code: REASON.INVALID_SESSION } satisfies ActionResponse, 400);
    const body: unknown = await c.req.json().catch(() => null);
    return respond(await actions.setTicket(id, isObject(body) && "ticket" in body ? body.ticket : undefined));
  });

  app.post("/api/sessions/:id/reviewed", async (c) => {
    const id = c.req.param("id");
    if (!SESSION_ID.test(id)) return c.json({ ok: false, code: REASON.INVALID_SESSION } satisfies ActionResponse, 400);
    return respond(await actions.markReviewed(id));
  });

  // Re-reads the status line files now instead of waiting for the next tick; the new snapshot
  // reaches the page through the stream.
  app.post("/api/limits/refresh", (c) => {
    service.refreshSoon();
    return c.json({ ok: true });
  });

  app.get("/api/health", (c) => c.json({ ok: true }));

  app.get("/api/snapshot", async (c) => {
    const snap = service.current() ?? (await service.build());
    return c.json(snap);
  });

  // ?notify=1: this page has notification permission and shows them itself (see routeNotification).
  app.get("/api/stream", (c) => {
    const pageNotifies = c.req.query("notify") === "1";
    return streamSSE(c, async (stream) => {
      const queue: { event: string; data: string }[] = [];
      let wake: (() => void) | null = null;
      const push = (event: string, data: unknown) => {
        queue.push({ event, data: JSON.stringify(data) });
        wake?.();
      };
      const unsubscribe = service.subscribe((s) => push("snapshot", s));
      const unsubscribeNotifications = pageNotifies
        ? service.subscribeNotifications((n) => push("notification", n satisfies NotificationEvent))
        : () => {};
      stream.onAbort(() => {
        unsubscribe();
        unsubscribeNotifications();
        wake?.();
      });

      while (!stream.aborted) {
        const next = queue.shift();
        if (next) {
          await stream.writeSSE(next);
          continue;
        }
        await new Promise<void>((resolve) => {
          wake = resolve;
          setTimeout(resolve, 5_000); // keep-alive: lets the UI detect a dead stream fast
        });
        wake = null;
        if (queue.length === 0 && !stream.aborted) await stream.writeSSE({ event: "ping", data: "" });
      }
    });
  });

  return app;
}
