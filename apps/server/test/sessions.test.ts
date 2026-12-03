import { describe, expect, it } from "vitest";
import { isAlive, parsePsOutput, parseSessionFile } from "../src/sessions/parse.ts";

const base = {
  pid: 4242,
  sessionId: "00000000-0000-0000-0000-000000000001",
  cwd: "/tmp/project",
  startedAt: 1_700_000_000_000,
  procStart: "Thu Dec  3 14:38:37 2026",
  name: "builder",
  status: "busy",
};

describe("parseSessionFile", () => {
  it("reads the fields the UI needs", () => {
    const s = parseSessionFile({ ...base, bridgeSessionId: "session_x" });
    expect(s?.name).toBe("builder");
    expect(s?.bridgeSessionId).toBe("session_x");
  });

  it("treats a missing bridgeSessionId as not remote", () => {
    expect(parseSessionFile(base)?.bridgeSessionId).toBeNull();
  });

  it("rejects malformed files", () => {
    expect(parseSessionFile({ pid: "x" })).toBeNull();
    expect(parseSessionFile(null)).toBeNull();
  });
});

describe("liveness", () => {
  const ps = parsePsOutput(" 4242 Thu Dec  3 14:38:37 2026\n 999 Wed Dec  2 10:00:00 2026\n");

  it("is alive when pid exists and start time matches (whitespace-insensitive)", () => {
    expect(isAlive(parseSessionFile(base)!, ps)).toBe(true);
  });

  it("is dead when the pid is gone", () => {
    expect(isAlive(parseSessionFile({ ...base, pid: 1 })!, ps)).toBe(false);
  });

  it("is dead when the pid was reused by another process", () => {
    expect(isAlive(parseSessionFile({ ...base, pid: 999 })!, ps)).toBe(false);
  });
});
