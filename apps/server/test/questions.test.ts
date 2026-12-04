import { describe, expect, it } from "vitest";
import { parseQuestions, validateAnswers } from "../src/approvals/questions.ts";
import { ApprovalStore, headlineFor } from "../src/approvals/store.ts";

const SID = "00000000-0000-4000-8000-000000000001";

/** The tool input shape Claude Code sent in the live spike (2.1.336). */
const input = {
  questions: [
    { question: "Which color do you prefer?", header: "Color", multiSelect: false, options: [{ label: "Red" }, { label: "Green", description: "calm" }, { label: "Blue" }] },
    { question: "Which fruits do you like?", header: "Fruits", multiSelect: true, options: [{ label: "Apple" }, { label: "Banana" }, { label: "Cherry" }, { label: "Mango" }] },
  ],
};

describe("parseQuestions", () => {
  it("reads AskUserQuestion input into question items", () => {
    const qs = parseQuestions("AskUserQuestion", input)!;
    expect(qs).toHaveLength(2);
    expect(qs[0]).toEqual({
      question: "Which color do you prefer?",
      header: "Color",
      multiSelect: false,
      options: [
        { label: "Red", description: null },
        { label: "Green", description: "calm" },
        { label: "Blue", description: null },
      ],
    });
    expect(qs[1]!.multiSelect).toBe(true);
  });

  it.each([
    ["another tool", "Bash", input],
    ["no questions", "AskUserQuestion", {}],
    ["an option without a label", "AskUserQuestion", { questions: [{ question: "Q?", options: [{ description: "x" }] }] }],
    ["a question without options", "AskUserQuestion", { questions: [{ question: "Q?", options: [] }] }],
    ["the same question twice (answers are keyed by text)", "AskUserQuestion", { questions: [input.questions[0], input.questions[0]] }],
  ])("returns null for %s, so the card falls back to Approve/Deny", (_label, tool, raw) => {
    expect(parseQuestions(tool, raw)).toBeNull();
  });
});

describe("validateAnswers", () => {
  const qs = parseQuestions("AskUserQuestion", input)!;

  it("builds the answers map Claude Code takes: label, or labels joined with ', '", () => {
    expect(validateAnswers(qs, { "Which color do you prefer?": "Blue", "Which fruits do you like?": ["Mango", "Cherry"] })).toEqual({
      "Which color do you prefer?": "Blue",
      // Claude's option order, not click order
      "Which fruits do you like?": "Cherry, Mango",
    });
  });

  it.each([
    ["a missing question", { "Which color do you prefer?": "Blue" }],
    ["an extra key", { "Which color do you prefer?": "Blue", "Which fruits do you like?": ["Apple"], "Injected?": "x" }],
    ["a label that isn't an option", { "Which color do you prefer?": "Purple", "Which fruits do you like?": ["Apple"] }],
    ["an empty multi-select", { "Which color do you prefer?": "Blue", "Which fruits do you like?": [] }],
    ["a repeated label", { "Which color do you prefer?": "Blue", "Which fruits do you like?": ["Apple", "Apple"] }],
    ["an array for a single-choice question", { "Which color do you prefer?": ["Blue"], "Which fruits do you like?": ["Apple"] }],
    ["a string for a multi-select question", { "Which color do you prefer?": "Blue", "Which fruits do you like?": "Apple" }],
    ["not an object", ["Blue"]],
  ])("rejects %s", (_label, raw) => {
    expect(validateAnswers(qs, raw)).toBeNull();
  });
});

describe("ApprovalStore with questions", () => {
  it("shows the first question as the headline and carries the questions to the UI", () => {
    expect(headlineFor("AskUserQuestion", input)).toBe("Which color do you prefer?");
    const store = new ApprovalStore();
    void store.wait(SID, "AskUserQuestion", input, 50);
    expect(store.forSession(SID)[0]!.questions).toHaveLength(2);
    expect(new ApprovalStore().forSession(SID)).toEqual([]);
  });

  it("an allow needs valid answers; a bad click leaves the question pending", async () => {
    const store = new ApprovalStore();
    const waiting = store.wait(SID, "AskUserQuestion", input, 5000);
    const [req] = store.forSession(SID);
    expect(store.decide(SID, req!.id, "allow")).toBe("bad_answers");
    expect(store.decide(SID, req!.id, "allow", { "Which color do you prefer?": "Blue" })).toBe("bad_answers");
    expect(store.count()).toBe(1);
    expect(store.decide(SID, req!.id, "allow", { "Which color do you prefer?": "Red", "Which fruits do you like?": ["Apple"] })).toBe("ok");
    await expect(waiting).resolves.toEqual({
      decision: "allow",
      answers: { "Which color do you prefer?": "Red", "Which fruits do you like?": "Apple" },
    });
  });

  it("a permission request ignores answers and resolves with the bare decision", async () => {
    const store = new ApprovalStore();
    const waiting = store.wait(SID, "Bash", { command: "ls" }, 5000);
    const [req] = store.forSession(SID);
    expect(req!.questions).toBeNull();
    expect(store.decide(SID, req!.id, "allow", { x: "y" })).toBe("ok");
    await expect(waiting).resolves.toEqual({ decision: "allow" });
  });
});

describe("ApprovalStore tells Hive when a prompt is resolved", () => {
  const AGENT = "a3ede806254d8fc16";

  it("a click resolves it, for that session and agent", async () => {
    const resolved: unknown[] = [];
    const store = new ApprovalStore(() => {}, (sid, agent) => resolved.push([sid, agent]));
    const waiting = store.wait(SID, "Bash", { command: "ls" }, 5000, undefined, AGENT);
    store.decide(SID, store.forSession(SID)[0]!.id, "allow");
    await waiting;
    expect(resolved).toEqual([[SID, AGENT]]);
  });

  it("the hook dying early (answered in the terminal) resolves it", async () => {
    const resolved: unknown[] = [];
    const store = new ApprovalStore(() => {}, (sid) => resolved.push(sid));
    const ctrl = new AbortController();
    const waiting = store.wait(SID, "Bash", {}, 600_000, ctrl.signal);
    ctrl.abort();
    await waiting;
    expect(resolved).toEqual([SID]);
  });

  it("a timeout does NOT resolve it: the prompt is still open in the terminal", async () => {
    const resolved: unknown[] = [];
    const store = new ApprovalStore(() => {}, (sid) => resolved.push(sid));
    await store.wait(SID, "Bash", {}, 10);
    expect(resolved).toEqual([]);
  });

  it("the hook giving up near the limit does NOT resolve it either", async () => {
    const resolved: unknown[] = [];
    const store = new ApprovalStore(() => {}, (sid) => resolved.push(sid));
    const ctrl = new AbortController();
    // timeout 40 ms → the last 30 s margin covers the whole wait: any abort is "gave up".
    const waiting = store.wait(SID, "Bash", {}, 40, ctrl.signal);
    setTimeout(() => ctrl.abort(), 5);
    await waiting;
    expect(resolved).toEqual([]);
  });
});
