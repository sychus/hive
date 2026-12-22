import { describe, expect, it } from "vitest";
import { asksForReply, lastReply } from "../src/events/asks.ts";

describe("asksForReply", () => {
  it.each([
    "Listo el cambio.\n\n¿Lo mergeo a main?",
    "Want me to send this draft to Dana?",
    "Decime cuál de las dos preferís.",
    "Both options work. Let me know which one.",
    "**¿Arranco?**",
  ])("asks: %s", (text) => expect(asksForReply(text)).toBe(true));

  it.each([
    "Done: three migrations, all tests green.",
    "Este ciclo no trae nada nuevo. Sigue retenido #6888 hasta que decidas sobre el borrador.\n\n`Unit tests` seguían corriendo.",
    "See https://example.com/search?q=1 and run `rg 'a?'`.",
    "```ts\nconst x = a ? b : c;\n```\nApplied.",
    "Why did it fail? The port was taken.\n\nI freed it.\n\nRestarted.\n\nAll good.",
  ])("stays quiet: %s", (text) => expect(asksForReply(text)).toBe(false));
});

describe("lastReply", () => {
  const m = (role: "user" | "assistant" | "activity", text: string) => ({ id: text, role, text, tools: [], live: false, at: null });

  it("skips tool activity and forgets a message you already answered", () => {
    expect(lastReply([m("assistant", "¿Sigo?"), m("activity", "")])).toBe("¿Sigo?");
    expect(lastReply([m("assistant", "¿Sigo?"), m("user", "dale")])).toBeNull();
  });
});
