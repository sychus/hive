import { describe, expect, it, vi } from "vitest";
import { REASON } from "@hive/contracts";
import type { TerminalAdapter } from "../src/actions/iterm.ts";
import { findPane, literalArg, routedAdapter, tmuxAdapter } from "../src/actions/tmux-send.ts";

const LISTING = "%0\tmain\t/dev/ttys008\n%3\tt-mxetxawi\t/dev/ttys024\n";

function fakeTmux(listing: string | null = LISTING, failOn: string | null = null) {
  const calls: string[][] = [];
  const run = vi.fn(async (args: string[]) => {
    calls.push(args);
    if (args.includes("list-panes")) return listing;
    return failOn && args.includes(failOn) ? null : "";
  });
  return { calls, tmux: tmuxAdapter("hive", run, 0) };
}

const iterm = (): TerminalAdapter & { send: ReturnType<typeof vi.fn>; close: ReturnType<typeof vi.fn> } => ({
  send: vi.fn(async () => ({ ok: true as const })),
  close: vi.fn(async () => "closed" as const),
});

describe("sending to a session in Hive's own terminal", () => {
  it("finds the pane by its exact tty", () => {
    expect(findPane(LISTING, "/dev/ttys024")).toEqual({ pane: "%3", session: "t-mxetxawi" });
    expect(findPane(LISTING, "/dev/ttys02")).toBeNull();
    expect(findPane("", "/dev/ttys024")).toBeNull();
  });

  it("types the text literally into the pane, then Enter as a separate key", async () => {
    const { calls, tmux } = fakeTmux();
    const fallback = iterm();
    const res = await routedAdapter(tmux, fallback).send("/dev/ttys024", "-n hola; rm -rf x");
    expect(res).toEqual({ ok: true });
    expect(calls[1]).toEqual(["-L", "hive", "send-keys", "-t", "%3", "-l", "--", "-n hola; rm -rf x"]);
    expect(calls[2]).toEqual(["-L", "hive", "send-keys", "-t", "%3", "Enter"]);
    expect(fallback.send).not.toHaveBeenCalled();
  });

  it("keeps a trailing semicolon, which tmux would otherwise read as its command separator", () => {
    expect(literalArg("done;")).toBe(String.raw`done\;`);
    expect(literalArg("a;b")).toBe("a;b");
    expect(literalArg("plain")).toBe("plain");
  });

  it("a tty that is not one of Hive's panes goes to iTerm2 unchanged", async () => {
    const { calls, tmux } = fakeTmux();
    const fallback = iterm();
    await routedAdapter(tmux, fallback).send("/dev/ttys099", "hi");
    expect(fallback.send).toHaveBeenCalledWith("/dev/ttys099", "hi");
    expect(calls).toHaveLength(1);
  });

  it("no tmux server (or no tmux at all) falls back to iTerm2", async () => {
    const { tmux } = fakeTmux(null);
    const fallback = iterm();
    await routedAdapter(tmux, fallback).send("/dev/ttys024", "hi");
    expect(fallback.send).toHaveBeenCalledOnce();
  });

  it("a pane that went away between the lookup and the keys is a failure, never a silent success", async () => {
    const { tmux } = fakeTmux(LISTING, "send-keys");
    const res = await routedAdapter(tmux, iterm()).send("/dev/ttys024", "hi");
    expect(res).toEqual({ ok: false, code: REASON.NO_TERMINAL });
  });

  it("close ends that pane's tab by exact session name, and other ttys still go to iTerm2", async () => {
    const { calls, tmux } = fakeTmux();
    const fallback = iterm();
    const adapter = routedAdapter(tmux, fallback);
    expect(await adapter.close("/dev/ttys024")).toBe("closed");
    expect(calls[1]).toEqual(["-L", "hive", "kill-session", "-t", "=t-mxetxawi"]);
    expect(await adapter.close("/dev/ttys099")).toBe("closed");
    expect(fallback.close).toHaveBeenCalledWith("/dev/ttys099");
  });
});
