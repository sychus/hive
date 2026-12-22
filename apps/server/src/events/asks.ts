import { THREAD_ROLE, type ThreadMessage } from "@hive/contracts";

/** Direct requests for a reply that don't need a question mark (Spanish and English). */
const REQUEST =
  /av[ií]same|decime|\bdime\b|confirm[aá]me|contame|pasame|necesito (que|tu)\b|espero tu |\blet me know\b|\btell me (which|whether|if|what)\b|\bplease (confirm|approve|decide|choose)\b|\bi need (you|your)\b|\bwaiting for your\b|\bwant me to\b|\bshould i\b|\byour call\b/i;
/** A question mark that closes a sentence, not one inside a path or a token. */
const QUESTION = /\?(?=$|[\s)\]"'*_»”])/;
/** Questions are asked at the end; earlier ones are usually rhetorical or already answered. */
const CLOSING_BLOCKS = 3;

/** Actions that can't be taken back quietly: confirming one of these is an explicit permission. */
const RISKY =
  /commit|comite|push|merge|delete|borr|elimin|deploy|desplie|publi[cs]|\bpost(ear|eo|ealo)?\b|\bsend\b|env[ií]|\bmand[oae]|\bforce|\breset\b|\bdrop\b|rm -rf|restart|reinici|\bsubo\b|approv|aprob|aprueb/i;

export const ASK = { NONE: "none", REPLY: "reply", CONFIRMATION: "confirmation" } as const;
export type Ask = (typeof ASK)[keyof typeof ASK];

/** What this message leaves the human owing: nothing, a reply, or a go-ahead for something risky. */
export function askIn(text: string): Ask {
  const prose = text
    .replace(/```[\s\S]*?```/g, " ")
    // Inline code keeps its words ("run `git push`?") but its question marks are not questions.
    .replace(/`([^`\n]*)`/g, (_, code: string) => code.replaceAll("?", ""))
    .replace(/https?:\/\/\S+/g, " ")
    .replace(/^\s*>.*$/gm, " ");
  const closing = prose.split(/\n\s*\n/).filter((b) => b.trim()).slice(-CLOSING_BLOCKS);
  // Only the sentence that asks counts: "Pushed. Want more tests?" confirms nothing risky.
  const asking = closing
    .flatMap((b) => b.split(/(?<=[.!?])[*_"')\]]*\s+|\n+/))
    .filter((s) => QUESTION.test(s) || REQUEST.test(s));
  if (asking.length === 0) return ASK.NONE;
  return asking.some((s) => RISKY.test(s)) ? ASK.CONFIRMATION : ASK.REPLY;
}

/** What Claude said last, unless the human has already written something after it. */
export function lastReply(thread: ThreadMessage[]): string | null {
  for (let i = thread.length - 1; i >= 0; i--) {
    const m = thread[i]!;
    if (m.role === THREAD_ROLE.USER) return null;
    if (m.role === THREAD_ROLE.ASSISTANT) return m.text;
  }
  return null;
}
