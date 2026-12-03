import { isObject, num, str, type JsonObject } from "../shared/json.ts";

export interface SessionFile {
  pid: number;
  sessionId: string;
  cwd: string;
  name: string;
  startedAt: number;
  procStart: string | null;
  version: string | null;
  kind: string | null;
  status: string | null;
  statusUpdatedAt: number | null;
  bridgeSessionId: string | null;
}

/** Parses `~/.claude/sessions/<pid>.json`. Returns null for anything malformed. */
export function parseSessionFile(raw: unknown): SessionFile | null {
  if (!isObject(raw)) return null;
  const o: JsonObject = raw;
  const pid = num(o.pid);
  const sessionId = str(o.sessionId);
  const cwd = str(o.cwd);
  const startedAt = num(o.startedAt);
  if (pid === null || !sessionId || !cwd || startedAt === null) return null;

  return {
    pid,
    sessionId,
    cwd,
    name: str(o.name) ?? sessionId.slice(0, 8),
    startedAt,
    procStart: str(o.procStart),
    version: str(o.version),
    kind: str(o.kind),
    status: str(o.status),
    statusUpdatedAt: num(o.statusUpdatedAt),
    bridgeSessionId: str(o.bridgeSessionId),
  };
}

const normalize = (s: string) => s.trim().replace(/\s+/g, " ");

/**
 * Parses `TZ=UTC LC_ALL=C ps -o pid=,lstart= -p ...` output into pid → start string.
 * Same format as `procStart` in the session file, so they compare directly.
 */
export function parsePsOutput(output: string): Map<number, string> {
  const result = new Map<number, string>();
  for (const line of output.split("\n")) {
    const match = /^\s*(\d+)\s+(.+)$/.exec(line);
    if (!match?.[1] || !match[2]) continue;
    result.set(Number(match[1]), normalize(match[2]));
  }
  return result;
}

/** A pid is ours only if it is alive AND started when the session file says (guards against pid reuse). */
export function isAlive(session: SessionFile, psStarts: Map<number, string>): boolean {
  const live = psStarts.get(session.pid);
  if (!live) return false;
  if (!session.procStart) return true;
  return live === normalize(session.procStart);
}
