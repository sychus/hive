import { describe, expect, it } from "vitest";
import { askIn, lastReply } from "../src/events/asks.ts";

describe("askIn", () => {
  it.each([
    "Listo el cambio.\n\n¿Lo mergeo a main?",
    "¿Commiteo y pusheo?",
    "Want me to send this draft to Dana?",
    "Should I run `git push`?",
    "Confirmame si borro la rama.",
  ])("needs your permission: %s", (text) => expect(askIn(text)).toBe("confirmation"));

  it.each([
    "Decime cuál de las dos preferís.",
    "Both options work. Let me know which one.",
    "**¿Arranco?**",
    "Commit hecho y pusheado. ¿Querés que agregue tests?",
  ])("asks: %s", (text) => expect(askIn(text)).toBe("reply"));

  it.each([
    "Done: three migrations, all tests green.",
    "Este ciclo no trae nada nuevo. Sigue retenido #6888 hasta que decidas sobre el borrador.\n\n`Unit tests` seguían corriendo.",
    "See https://example.com/search?q=1 and run `rg 'a?'`.",
    "```ts\nconst x = a ? b : c;\n```\nApplied.",
    "Why did it fail? The port was taken.\n\nI freed it.\n\nRestarted.\n\nAll good.",
  ])("stays quiet: %s", (text) => expect(askIn(text)).toBe("none"));
});

describe("lastReply", () => {
  const m = (role: "user" | "assistant" | "activity", text: string) => ({ id: text, role, text, tools: [], live: false, at: null });

  it("skips tool activity and forgets a message you already answered", () => {
    expect(lastReply([m("assistant", "¿Sigo?"), m("activity", "")])).toBe("¿Sigo?");
    expect(lastReply([m("assistant", "¿Sigo?"), m("user", "dale")])).toBeNull();
  });
});
