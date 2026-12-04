import { createNodeWebSocket } from "@hono/node-ws";
import { describe, expect, it, vi } from "vitest";
import { allowedOrigins } from "../src/actions/guard.ts";
import { createApp, type Actions } from "../src/http/app.ts";
import { TERMINAL_GUARD, checkTerminalUpgrade } from "../src/terminal/guard.ts";
import { TerminalManager, initialSize, parseClientMessage, shellEnv, type PtyLike } from "../src/terminal/manager.ts";
import { mountTerminal } from "../src/terminal/route.ts";

const ORIGINS = allowedOrigins(5173, 4777);
const HOST = "127.0.0.1:4777";

function fakePty(pid: number) {
  const exits: ((e: { exitCode: number }) => void)[] = [];
  const pty = {
    pid,
    onData: () => ({ dispose() {} }),
    onExit: (l: (e: { exitCode: number }) => void) => {
      exits.push(l);
      return { dispose() {} };
    },
    write: vi.fn(),
    resize: vi.fn(),
    kill: vi.fn(),
  } satisfies PtyLike;
  return { pty, exit: (exitCode = 0) => exits.forEach((l) => l({ exitCode })) };
}

describe("terminal upgrade guard", () => {
  it("accepts our own UI on loopback", () => {
    expect(checkTerminalUpgrade(HOST, "http://127.0.0.1:5173", 4777, ORIGINS)).toBe(TERMINAL_GUARD.OK);
    expect(checkTerminalUpgrade("localhost:4777", "http://localhost:5173", 4777, ORIGINS)).toBe(TERMINAL_GUARD.OK);
  });

  it("refuses any page on another site (cross-site WebSocket hijacking)", () => {
    expect(checkTerminalUpgrade(HOST, "https://evil.example", 4777, ORIGINS)).toBe(TERMINAL_GUARD.BAD_ORIGIN);
  });

  it("refuses an upgrade without Origin, and the opaque null Origin", () => {
    expect(checkTerminalUpgrade(HOST, undefined, 4777, ORIGINS)).toBe(TERMINAL_GUARD.NO_ORIGIN);
    expect(checkTerminalUpgrade(HOST, "null", 4777, ORIGINS)).toBe(TERMINAL_GUARD.BAD_ORIGIN);
  });

  it("refuses any non-loopback Host, even with an allowed Origin", () => {
    expect(checkTerminalUpgrade("hive.example.ts.net", "http://127.0.0.1:5173", 4777, ORIGINS)).toBe(TERMINAL_GUARD.BAD_HOST);
    expect(checkTerminalUpgrade("127.0.0.1:9999", "http://127.0.0.1:5173", 4777, ORIGINS)).toBe(TERMINAL_GUARD.BAD_HOST);
    expect(checkTerminalUpgrade(undefined, "http://127.0.0.1:5173", 4777, ORIGINS)).toBe(TERMINAL_GUARD.BAD_HOST);
  });
});

describe("GET /api/terminal", () => {
  const actions = {} as Actions;
  const service = { current: () => null, build: async () => ({}) as never, subscribe: () => () => {} };

  function appWithTerminal() {
    const app = createApp(service as never, 4777, actions, ORIGINS, null);
    const ws = createNodeWebSocket({ app });
    const spawn = vi.fn(() => fakePty(1).pty);
    const audit = vi.fn();
    mountTerminal(app, ws.upgradeWebSocket, { manager: new TerminalManager(spawn), port: 4777, origins: ORIGINS, audit });
    return { app, spawn, audit };
  }

  const upgrade = (origin: string | null) =>
    new Request(`http://${HOST}/api/terminal`, {
      headers: {
        host: HOST,
        upgrade: "websocket",
        connection: "Upgrade",
        "sec-websocket-version": "13",
        "sec-websocket-key": "dGhlIHNhbXBsZSBub25jZQ==",
        ...(origin ? { origin } : {}),
      },
    });

  it("returns 403 and never spawns a shell for a foreign Origin", async () => {
    const { app, spawn, audit } = appWithTerminal();
    const res = await app.request(upgrade("https://evil.example"));
    expect(res.status).toBe(403);
    expect(spawn).not.toHaveBeenCalled();
    expect(audit).toHaveBeenCalledWith("terminal_open", null, "refused:bad_origin");
  });

  it("returns 403 without Origin", async () => {
    const { app, spawn } = appWithTerminal();
    expect((await app.request(upgrade(null))).status).toBe(403);
    expect(spawn).not.toHaveBeenCalled();
  });
});

describe("TerminalManager", () => {
  it("caps how many shells can be open", () => {
    let pid = 0;
    const manager = new TerminalManager(() => fakePty(++pid).pty, 2);
    expect(manager.open(80, 24)).not.toBeNull();
    expect(manager.open(80, 24)).not.toBeNull();
    expect(manager.open(80, 24)).toBeNull();
  });

  it("hangs up the shell on close, once", () => {
    const { pty } = fakePty(7);
    const manager = new TerminalManager(() => pty);
    manager.open(80, 24);
    manager.close(pty);
    manager.close(pty);
    expect(pty.kill).toHaveBeenCalledTimes(1);
    expect(pty.kill).toHaveBeenCalledWith("SIGHUP");
    expect(manager.count).toBe(0);
  });

  it("frees the slot when the shell exits on its own (typing exit)", () => {
    const fake = fakePty(8);
    const manager = new TerminalManager(() => fake.pty, 1);
    manager.open(80, 24);
    fake.exit(0);
    expect(manager.count).toBe(0);
    manager.close(fake.pty);
    expect(fake.pty.kill).not.toHaveBeenCalled();
  });

  it("closeAll hangs up every shell (server shutdown)", () => {
    const a = fakePty(1);
    const b = fakePty(2);
    const queue = [a.pty, b.pty];
    const manager = new TerminalManager(() => queue.shift() as PtyLike);
    manager.open(80, 24);
    manager.open(80, 24);
    manager.closeAll();
    expect(a.pty.kill).toHaveBeenCalled();
    expect(b.pty.kill).toHaveBeenCalled();
    expect(manager.count).toBe(0);
  });
});

describe("terminal frames", () => {
  it("parses input and resize envelopes", () => {
    expect(parseClientMessage(JSON.stringify({ type: "input", data: "ls\r" }))).toEqual({ type: "input", data: "ls\r" });
    expect(parseClientMessage(JSON.stringify({ type: "resize", cols: 120, rows: 40 }))).toEqual({ type: "resize", cols: 120, rows: 40 });
  });

  it("drops anything else: raw text, bad sizes, unknown types, binary", () => {
    expect(parseClientMessage("ls\r")).toBeNull();
    expect(parseClientMessage(JSON.stringify({ type: "resize", cols: 0, rows: 40 }))).toBeNull();
    expect(parseClientMessage(JSON.stringify({ type: "resize", cols: 120.5, rows: 40 }))).toBeNull();
    expect(parseClientMessage(JSON.stringify({ type: "resize", cols: 9999, rows: 40 }))).toBeNull();
    expect(parseClientMessage(JSON.stringify({ type: "exec", data: "rm" }))).toBeNull();
    expect(parseClientMessage(new ArrayBuffer(4))).toBeNull();
    expect(parseClientMessage(JSON.stringify({ type: "input", data: "x".repeat(70_000) }))).toBeNull();
  });

  it("takes the initial size from the URL, falling back to 80×24", () => {
    expect(initialSize("132", "43")).toEqual({ cols: 132, rows: 43 });
    expect(initialSize(undefined, "abc")).toEqual({ cols: 80, rows: 24 });
    expect(initialSize("-5", "100000")).toEqual({ cols: 80, rows: 24 });
  });
});

describe("shellEnv", () => {
  it("drops the server's own variables and keeps yours", () => {
    const env = shellEnv({
      HOME: "/Users/me",
      SHELL: "/bin/zsh",
      PATH: "/repo/node_modules/.bin:/opt/homebrew/bin:/usr/bin",
      npm_lifecycle_event: "dev",
      PNPM_SCRIPT_SRC_DIR: "/repo",
      CLAUDECODE: "1",
      CLAUDE_CODE_ENTRYPOINT: "cli",
      EDITOR: "nvim",
    });
    expect(env.HOME).toBe("/Users/me");
    expect(env.EDITOR).toBe("nvim");
    expect(env.PATH).toBe("/opt/homebrew/bin:/usr/bin");
    expect(env.npm_lifecycle_event).toBeUndefined();
    expect(env.PNPM_SCRIPT_SRC_DIR).toBeUndefined();
    expect(env.CLAUDECODE).toBeUndefined();
    expect(env.CLAUDE_CODE_ENTRYPOINT).toBeUndefined();
    expect(env.TERM).toBe("xterm-256color");
    expect(env.HIVE_TERMINAL).toBe("1");
  });
});

describe("terminal tabs endpoints", () => {
  const actions = {} as Actions;
  const service = { current: () => null, build: async () => ({}) as never, subscribe: () => () => {} };

  function appWithTabs() {
    const app = createApp(service as never, 4777, actions, ORIGINS, null);
    const ws = createNodeWebSocket({ app });
    const tabs = { create: vi.fn(() => "t-new"), close: vi.fn() };
    const audit = vi.fn();
    mountTerminal(app, ws.upgradeWebSocket, { manager: new TerminalManager(vi.fn()), tabs, port: 4777, origins: ORIGINS, audit });
    return { app, tabs, audit };
  }
  const post = (path: string, origin: string, host = HOST) =>
    new Request(`http://${HOST}${path}`, { method: "POST", headers: { host, origin, "content-type": "application/json" }, body: "{}" });

  it("creates and closes tabs from our own UI, and audits both", async () => {
    const { app, tabs, audit } = appWithTabs();
    const created = await app.request(post("/api/terminal/tabs", "http://127.0.0.1:5173"));
    expect(await created.json()).toEqual({ ok: true, id: "t-new" });
    expect((await app.request(post("/api/terminal/tabs/t-new/close", "http://127.0.0.1:5173"))).status).toBe(200);
    expect(tabs.close).toHaveBeenCalledWith("t-new");
    expect(audit.mock.calls.map((c) => c[0])).toEqual(["terminal_tab_new", "terminal_tab_close"]);
  });

  it("refuses another site, and a non-loopback Host, before touching tmux", async () => {
    const { app, tabs } = appWithTabs();
    expect((await app.request(post("/api/terminal/tabs", "https://evil.example"))).status).toBe(403);
    expect((await app.request(post("/api/terminal/tabs/main/close", "http://127.0.0.1:5173", "hive.example.ts.net"))).status).toBe(403);
    expect(tabs.create).not.toHaveBeenCalled();
    expect(tabs.close).not.toHaveBeenCalled();
  });

  it("never passes an invalid tab id to tmux", async () => {
    const { app, tabs } = appWithTabs();
    expect((await app.request(post("/api/terminal/tabs/-t/close", "http://127.0.0.1:5173"))).status).toBe(400);
    expect(tabs.close).not.toHaveBeenCalled();
  });
});
