import { spawn } from "node:child_process";
import { mkdtemp, writeFile } from "node:fs/promises";
import { createServer, type Server } from "node:http";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import type { Decision } from "@hive/contracts";
import { allowedOrigins } from "../src/actions/guard.ts";
import { ApprovalStore, headlineFor } from "../src/approvals/store.ts";
import { createApp, type Actions } from "../src/http/app.ts";

const SID = "00000000-0000-4000-8000-000000000001";
const TOKEN = "t".repeat(64);

describe("ApprovalStore", () => {
  it("resolves the waiter with the human's decision", async () => {
    const store = new ApprovalStore();
    const waiting = store.wait(SID, "Bash", { command: "ls" }, 5000);
    const [req] = store.forSession(SID);
    expect(store.decide(SID, req!.id, "allow")).toBe("ok");
    await expect(waiting).resolves.toBe("allow");
    expect(store.count()).toBe(0);
  });

  it("never decides by itself: timeout and abort both mean no decision", async () => {
    const store = new ApprovalStore();
    await expect(store.wait(SID, "Bash", {}, 10)).resolves.toBeNull();
    const ctrl = new AbortController();
    const waiting = store.wait(SID, "Bash", {}, 5000, ctrl.signal);
    ctrl.abort(); // the terminal answered first and Claude Code killed the hook
    await expect(waiting).resolves.toBeNull();
    expect(store.count()).toBe(0);
  });

  it("a click only counts for that exact request and session", async () => {
    const store = new ApprovalStore();
    const waiting = store.wait(SID, "Bash", {}, 50);
    const [req] = store.forSession(SID);
    expect(store.decide("00000000-0000-4000-8000-000000000999", req!.id, "allow")).toBe("gone");
    expect(store.decide(SID, "00000000-0000-4000-8000-00000000beef", "allow")).toBe("gone");
    await expect(waiting).resolves.toBeNull();
    expect(store.decide(SID, req!.id, "allow")).toBe("gone"); // too late
  });

  it("headline shows exactly what is being approved", () => {
    expect(headlineFor("Bash", { command: "rm -rf build" })).toBe("rm -rf build");
    expect(headlineFor("Edit", { file_path: "/x/a.ts", old_string: "a" })).toBe("Edit /x/a.ts");
    expect(headlineFor("mcp__x__y", null)).toBe("mcp__x__y");
  });
});

function appWithStore(store: ApprovalStore) {
  const actions: Actions = {
    sendMessage: async () => ({ ok: true }),
    markReviewed: async () => ({ ok: true }),
    waitForApproval: (sid, tool, input, signal) => store.wait(sid, tool, input, 2000, signal),
    decideApproval: async (sid, id, decision) =>
      store.decide(sid, id, decision as Decision) === "ok" ? { ok: true } : { ok: false, status: 409, code: "approval_gone" },
    deleteSession: async () => ({ ok: true }),
    setNotify: async () => ({ ok: true }),
  };
  const service = { current: () => null, build: async () => ({}) as never, subscribe: () => () => {} };
  return createApp(service as never, 4777, actions, allowedOrigins(5173, 4777), TOKEN);
}

const req = (path: string, headers: Record<string, string>, body: unknown) =>
  new Request(`http://127.0.0.1:4777${path}`, { method: "POST", headers: { host: "127.0.0.1:4777", ...headers }, body: JSON.stringify(body) });
const hookBody = { session_id: SID, tool_name: "Bash", tool_input: { command: "ls" } };

describe("hook endpoint guard", () => {
  const app = appWithStore(new ApprovalStore());

  it("needs the token", async () => {
    expect((await app.request(req("/api/hook/permission", { "content-type": "application/json" }, hookBody))).status).toBe(401);
    expect((await app.request(req("/api/hook/permission", { "content-type": "application/json", "x-hive-token": "x".repeat(64) }, hookBody))).status).toBe(401);
  });

  it("refuses anything coming from a browser (any Origin), even with the token", async () => {
    const res = await app.request(
      req("/api/hook/permission", { "content-type": "application/json", "x-hive-token": TOKEN, origin: "http://127.0.0.1:5173" }, hookBody),
    );
    expect(res.status).toBe(403);
  });
});

describe("approve from the UI, end to end through HTTP", () => {
  it("the hook's long request gets exactly the decision clicked in the UI", async () => {
    const store = new ApprovalStore();
    const app = appWithStore(store);
    const hook = app.request(req("/api/hook/permission", { "content-type": "application/json", "x-hive-token": TOKEN }, hookBody));
    await new Promise((r) => setTimeout(r, 20));
    const [pending] = store.forSession(SID);
    expect(pending?.headline).toBe("ls");

    const ui = { "content-type": "application/json", origin: "http://127.0.0.1:5173" };
    expect((await app.request(req(`/api/sessions/${SID}/approvals/${pending!.id}`, { ...ui, origin: "https://evil.example" }, { decision: "allow" }))).status).toBe(403);
    expect((await app.request(req(`/api/sessions/${SID}/approvals/${pending!.id}`, ui, { decision: "deny" }))).status).toBe(200);
    expect(await (await hook).json()).toEqual({ decision: "deny" });
    expect((await app.request(req(`/api/sessions/${SID}/approvals/${pending!.id}`, ui, { decision: "allow" }))).status).toBe(409);
  });
});

/** Runs the real scripts/permission-hook.mjs against a fake Hive server. */
async function runHook(respond: ((res: import("node:http").ServerResponse) => void) | "down" | "no-auth", killAfterMs?: number) {
  const dir = await mkdtemp(join(tmpdir(), "hive-hook-"));
  let server: Server | null = null;
  let port = 1; // nothing listens on port 1
  if (respond !== "down" && respond !== "no-auth") {
    server = createServer((_req, res) => respond(res));
    await new Promise<void>((r) => server!.listen(0, "127.0.0.1", r));
    port = (server.address() as { port: number }).port;
  }
  if (respond !== "no-auth") await writeFile(join(dir, "hook-auth.json"), JSON.stringify({ port, token: TOKEN }));
  const script = resolve(import.meta.dirname, "../../../scripts/permission-hook.mjs");
  const child = spawn(process.execPath, [script], { env: { ...process.env, HIVE_DATA_DIR: dir } });
  let out = "";
  child.stdout.on("data", (d) => (out += d));
  child.stdin.end(JSON.stringify({ hook_event_name: "PermissionRequest", session_id: SID, tool_name: "Bash", tool_input: { command: "ls" } }));
  if (killAfterMs) setTimeout(() => child.kill("SIGTERM"), killAfterMs);
  const code = await new Promise<number | null>((r) => child.on("exit", r));
  server?.closeAllConnections();
  server?.close();
  return { code, out };
}

const json = (body: unknown) => (res: import("node:http").ServerResponse) => {
  res.writeHead(200, { "content-type": "application/json" });
  res.end(JSON.stringify(body));
};

describe("scripts/permission-hook.mjs", () => {
  it("prints the documented allow output only for an explicit allow", async () => {
    const { code, out } = await runHook(json({ decision: "allow" }));
    expect(code).toBe(0);
    expect(JSON.parse(out)).toEqual({ hookSpecificOutput: { hookEventName: "PermissionRequest", decision: { behavior: "allow" } } });
  });

  it("prints a deny with a message for an explicit deny", async () => {
    const { out } = await runHook(json({ decision: "deny" }));
    expect(JSON.parse(out).hookSpecificOutput.decision).toEqual({ behavior: "deny", message: "Denied from Hive" });
  });

  it.each([
    ["no decision (timeout)", json({ decision: null })],
    ["a garbage answer", (res: import("node:http").ServerResponse) => res.end("not json")],
    ["an error status", (res: import("node:http").ServerResponse) => { res.writeHead(500); res.end("{\"decision\":\"allow\"}"); }],
    ["an unknown decision", json({ decision: "yes please" })],
  ])("stays silent on %s, leaving the terminal prompt in place", async (_label, respond) => {
    const { code, out } = await runHook(respond);
    expect(code).toBe(0);
    expect(out).toBe("");
  });

  it("stays silent when Hive isn't running or never wrote its auth file", async () => {
    for (const mode of ["down", "no-auth"] as const) {
      const { code, out } = await runHook(mode);
      expect(code).toBe(0);
      expect(out).toBe("");
    }
  });

  it("exits silently when Claude Code kills it (the terminal answered first)", async () => {
    const { code, out } = await runHook(() => {}, 150); // server never answers
    expect(code).toBe(0);
    expect(out).toBe("");
  });
});
