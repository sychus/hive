import { readdir } from "node:fs/promises";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { parseJsonLine } from "../shared/json.ts";
import { FileTail } from "../shared/tail.ts";
import { applyLine, createTranscriptState, summarize, type TranscriptState, type TranscriptSummary } from "./parse.ts";

interface Tracked {
  tail: FileTail;
  state: TranscriptState;
}

/**
 * Finds `projects/<any>/<sessionId>.jsonl` by globbing instead of encoding the cwd:
 * a session can change cwd mid-flight, but its transcript stays where it was created.
 */
export async function locateTranscript(projectsDir: string, sessionId: string): Promise<string | null> {
  let dirs: string[];
  try {
    dirs = await readdir(projectsDir);
  } catch {
    return null;
  }
  for (const dir of dirs) {
    const candidate = join(projectsDir, dir, `${sessionId}.jsonl`);
    if (existsSync(candidate)) return candidate;
  }
  return null;
}

export class TranscriptStore {
  private tracked = new Map<string, Tracked>();
  private located = new Map<string, string>();

  constructor(private readonly projectsDir: string) {}

  async pathFor(sessionId: string): Promise<string | null> {
    const cached = this.located.get(sessionId);
    if (cached) return cached;
    const found = await locateTranscript(this.projectsDir, sessionId);
    if (found) this.located.set(sessionId, found);
    return found;
  }

  /** Reads only the bytes appended since the last call. */
  async summary(key: string, path: string, threadLimit: number): Promise<TranscriptSummary> {
    let entry = this.tracked.get(key);
    if (!entry) {
      entry = { tail: new FileTail(path), state: createTranscriptState() };
      this.tracked.set(key, entry);
    }
    const { lines, reset } = await entry.tail.read();
    if (reset) entry.state = createTranscriptState();
    for (const line of lines) {
      const obj = parseJsonLine(line);
      if (obj) applyLine(entry.state, obj);
    }
    return summarize(entry.state, threadLimit);
  }

  /** Drops state for transcripts that are no longer of interest. */
  retain(keys: Set<string>): void {
    for (const key of this.tracked.keys()) if (!keys.has(key)) this.tracked.delete(key);
  }
}
