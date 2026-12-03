import { readdir, readFile, stat } from "node:fs/promises";
import { dirname, join } from "node:path";
import type { AgentInfo } from "@hive/contracts";
import type { TranscriptStore } from "../transcripts/store.ts";
import { agentState, parseAgentMeta } from "./parse.ts";

/** Subagents live next to the main transcript: `<project>/<sessionId>/subagents/agent-<id>.{jsonl,meta.json}`. */
export async function readAgents(
  transcriptPath: string,
  sessionId: string,
  parentOnline: boolean,
  store: TranscriptStore,
  activeWindowMs: number,
): Promise<AgentInfo[]> {
  const dir = join(dirname(transcriptPath), sessionId, "subagents");
  let files: string[];
  try {
    files = await readdir(dir);
  } catch {
    return [];
  }

  const now = Date.now();
  const metas = files.filter((f) => f.endsWith(".meta.json"));
  const agents = await Promise.all(
    metas.map(async (metaFile): Promise<AgentInfo | null> => {
      const id = metaFile.replace(/^agent-/, "").replace(/\.meta\.json$/, "");
      let meta;
      try {
        meta = parseAgentMeta(JSON.parse(await readFile(join(dir, metaFile), "utf8")));
      } catch {
        return null;
      }
      if (!meta) return null;

      const jsonl = join(dir, `agent-${id}.jsonl`);
      let mtime: number | null = null;
      try {
        mtime = (await stat(jsonl)).mtimeMs;
      } catch {
        mtime = null;
      }
      const summary = mtime === null ? null : await store.summary(`agent:${id}`, jsonl, 0);
      return {
        id,
        type: meta.agentType,
        description: meta.description,
        state: agentState(meta, parentOnline, mtime, now, activeWindowMs),
        lastActivityAt: summary?.lastActivityAt ?? null,
        usage: summary?.usage ?? { input: 0, output: 0, cacheRead: 0, cacheWrite5m: 0, cacheWrite1h: 0 },
        costUsd: summary?.cost.usd ?? 0,
        costPartial: summary?.cost.partial ?? false,
      };
    }),
  );
  return agents
    .filter((a): a is AgentInfo => a !== null)
    .sort((a, b) => (b.lastActivityAt ?? "").localeCompare(a.lastActivityAt ?? ""));
}
