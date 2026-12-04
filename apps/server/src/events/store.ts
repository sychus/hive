import { parseJsonLine } from "../shared/json.ts";
import { FileTail } from "../shared/tail.ts";
import { parseHookEvent, type RawHookEvent } from "./attention.ts";

// Parallel subagents multiply events per session: keep enough that a prompt still open after a
// long wait is never pushed out of the window that decides what is pending.
const PER_SESSION_CAP = 400;

/** Tails events.jsonl and keeps a bounded history per session plus a global feed. */
export class EventStore {
  private tail: FileTail;
  private bySession = new Map<string, RawHookEvent[]>();
  private recent: RawHookEvent[] = [];

  constructor(path: string, private readonly recentCap: number) {
    this.tail = new FileTail(path);
  }

  async refresh(): Promise<void> {
    const { lines, reset } = await this.tail.read();
    if (reset) {
      this.bySession.clear();
      this.recent = [];
    }
    for (const line of lines) {
      const e = parseHookEvent(parseJsonLine(line));
      if (!e) continue;
      const list = this.bySession.get(e.sessionId) ?? [];
      list.push(e);
      if (list.length > PER_SESSION_CAP) list.shift();
      this.bySession.set(e.sessionId, list);
      this.recent.push(e);
      if (this.recent.length > this.recentCap) this.recent.shift();
    }
  }

  forSession(sessionId: string): RawHookEvent[] {
    return this.bySession.get(sessionId) ?? [];
  }

  feed(): RawHookEvent[] {
    return [...this.recent].reverse();
  }
}
