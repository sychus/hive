import { THREAD_ROLE, type ThreadMessage } from "@hive/contracts";

/** Direct requests for a reply that don't need a question mark (Spanish and English). */
const REQUEST =
  /av[ií]same|decime|\bdime\b|confirm[aá]me|contame|pasame|necesito (que|tu)\b|espero tu |\blet me know\b|\btell me (which|whether|if|what)\b|\bplease (confirm|approve|decide|choose)\b|\bi need (you|your)\b|\bwaiting for your\b|\bwant me to\b|\bshould i\b|\byour call\b/i;
/** A question mark that closes a sentence, not one inside a path or a token. */
const QUESTION = /\?(?=$|[\s)\]"'*_»”])/;
/** Questions are asked at the end; earlier ones are usually rhetorical or already answered. */
const CLOSING_BLOCKS = 3;

/** Whether this message leaves the human owing a reply or a confirmation. */
export function asksForReply(text: string): boolean {
  const prose = text
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/`[^`\n]*`/g, " ")
    .replace(/https?:\/\/\S+/g, " ")
    .replace(/^\s*>.*$/gm, " ");
  const closing = prose.split(/\n\s*\n/).filter((b) => b.trim()).slice(-CLOSING_BLOCKS).join("\n");
  return QUESTION.test(closing) || REQUEST.test(closing);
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
