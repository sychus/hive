import { mkdtemp, utimes, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  NO_CONFIG,
  TicketConfigFile,
  branchTicket,
  extractTickets,
  isTicketKey,
  latestTicket,
  parseTicketConfig,
  promptText,
  ticketUrl,
  type TicketConfig,
} from "../src/tickets/tickets.ts";
import { applyLine, createTranscriptState, summarize } from "../src/transcripts/parse.ts";

const MINE: TicketConfig = { prefixes: ["ATS", "CAT5", "ABE", "AGC"], url: "https://acme.atlassian.net/browse/{key}" };
const user = (content: unknown, extra: object = {}) => ({ type: "user", timestamp: "2026-12-04T10:00:00.000Z", message: { role: "user", content }, ...extra });

describe("extractTickets", () => {
  it("with prefixes configured, only those count (TM- test cases and others don't)", () => {
    expect(extractTickets("fix ATS-847, see TM-16327 and CAT5-775, ABE-705", MINE)).toEqual(["ATS-847", "CAT5-775", "ABE-705"]);
  });

  it("with no prefixes, any key counts except the shapes that never are tickets", () => {
    // Seen in real tool calls: UTF-8, Z0-9, TAB-2 are not tickets.
    expect(extractTickets("UTF-8 SHA-256 ISO-8601 Z0-9 TAB-2 X1-2 PAY-2031 TM-16327", NO_CONFIG)).toEqual(["PAY-2031", "TM-16327"]);
  });

  it("is open to any number of prefixes: nothing about a tracker is hardcoded", () => {
    expect(extractTickets("NEWPROJ-12 ATS-1", { prefixes: ["NEWPROJ"], url: null })).toEqual(["NEWPROJ-12"]);
  });
});

describe("promptText: only what the person typed", () => {
  it("keeps prompts and slash-command args", () => {
    expect(promptText(user("work on ATS-847"))).toBe("work on ATS-847");
    expect(promptText(user("<command-name>/epic</command-name><command-args>start CAT5-775</command-args>"))).toContain("CAT5-775");
  });

  it("drops injected notices, meta lines, subagent lines and tool results", () => {
    expect(promptText(user("<task-notification>agent ATS-1 done</task-notification>"))).toBeNull();
    expect(promptText(user("ATS-2", { isMeta: true }))).toBeNull();
    expect(promptText(user("ATS-3", { isSidechain: true }))).toBeNull();
    expect(promptText(user([{ type: "tool_result", content: "ATS-4" }]))).toBeNull();
    // Measured: Claude Code flags the "continued from a previous conversation" recap this way.
    expect(promptText(user("This session is being continued... ATS-5", { isCompactSummary: true }))).toBeNull();
  });
});

describe("which ticket", () => {
  it("the one typed LAST wins, not the one typed most (you moved on)", () => {
    const mentions = ["ATS-847", "ATS-847", "ATS-847", "ATS-871"].map((key) => ({ key, at: null }));
    expect(latestTicket(mentions, MINE)).toBe("ATS-871");
    // A later mention outside the allowlist doesn't count.
    expect(latestTicket([...mentions, { key: "TM-16684", at: null }], MINE)).toBe("ATS-871");
    expect(latestTicket([], MINE)).toBeNull();
  });

  it("reads a branch named after its ticket, in any case", () => {
    expect(branchTicket("feat/ats-847-capacity-banners", MINE)).toBe("ATS-847");
    expect(branchTicket("CAT5-775", MINE)).toBe("CAT5-775");
    expect(branchTicket("main", MINE)).toBeNull();
    expect(branchTicket(null, MINE)).toBeNull();
  });

  it("the transcript collects keys from typed prompts only", () => {
    const state = createTranscriptState();
    applyLine(state, user("start ATS-847"));
    applyLine(state, user([{ type: "tool_result", content: "ABE-1" }]));
    applyLine(state, user("<task-notification>CAT5-9</task-notification>"));
    applyLine(state, user("now ATS-871 please"));
    expect(summarize(state, 10).ticketMentions.map((m) => m.key)).toEqual(["ATS-847", "ATS-871"]);
  });
});

describe("pinning and links", () => {
  it("a pinned value must be exactly one key", () => {
    expect(isTicketKey("ATS-847")).toBe(true);
    expect(isTicketKey("CAT5-1")).toBe(true);
    for (const bad of ["ats-847", "ATS-847 x", "ATS", "-1", "<b>ATS-1</b>", 7, null]) expect(isTicketKey(bad)).toBe(false);
  });

  it("builds links from the user's template, http(s) only", () => {
    expect(ticketUrl("ATS-847", MINE)).toBe("https://acme.atlassian.net/browse/ATS-847");
    expect(ticketUrl("ATS-847", { prefixes: null, url: "javascript:alert({key})" })).toBeNull();
    expect(ticketUrl("ATS-847", { prefixes: null, url: "https://x.example/no-placeholder" })).toBeNull();
    expect(ticketUrl("ATS-847", NO_CONFIG)).toBeNull();
  });

  it("parses config.json's tickets section, tolerating junk", () => {
    expect(parseTicketConfig({ tickets: { prefixes: ["ats", " cat5 ", "bad prefix", 3], url: "https://a/{key}" } })).toEqual({
      prefixes: ["ATS", "CAT5"],
      url: "https://a/{key}",
    });
    expect(parseTicketConfig({ tickets: { prefixes: [] } })).toEqual({ prefixes: null, url: null });
    expect(parseTicketConfig("nope")).toEqual(NO_CONFIG);
  });

  it("re-reads the config file when it changes: a new prefix needs no restart", async () => {
    const dir = await mkdtemp(join(tmpdir(), "hive-cfg-"));
    const path = join(dir, "config.json");
    const file = new TicketConfigFile(path);
    expect(await file.get()).toEqual(NO_CONFIG);
    await writeFile(path, JSON.stringify({ tickets: { prefixes: ["ATS"] } }));
    expect((await file.get()).prefixes).toEqual(["ATS"]);
    await writeFile(path, JSON.stringify({ tickets: { prefixes: ["ATS", "NEW"] } }));
    const later = new Date(Date.now() + 5000);
    await utimes(path, later, later);
    expect((await file.get()).prefixes).toEqual(["ATS", "NEW"]);
  });
});
