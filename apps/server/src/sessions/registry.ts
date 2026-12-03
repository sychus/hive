import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { run } from "../shared/exec.ts";
import { isAlive, parsePsOutput, parseSessionFile, type SessionFile } from "./parse.ts";

export interface LiveSession extends SessionFile {
  online: boolean;
}

/** Reads every `<pid>.json` in the sessions dir. Never touches the `.key` files next to them. */
export async function readSessions(sessionsDir: string): Promise<LiveSession[]> {
  let entries: string[];
  try {
    entries = await readdir(sessionsDir);
  } catch {
    return [];
  }

  const files = entries.filter((f) => /^\d+\.json$/.test(f));
  const parsed = await Promise.all(
    files.map(async (f) => {
      try {
        return parseSessionFile(JSON.parse(await readFile(join(sessionsDir, f), "utf8")));
      } catch {
        return null;
      }
    }),
  );
  const sessions = parsed.filter((s): s is SessionFile => s !== null);
  if (sessions.length === 0) return [];

  const ps = await run("ps", ["-o", "pid=,lstart=", "-p", sessions.map((s) => s.pid).join(",")], {
    TZ: "UTC",
    LC_ALL: "C",
  });
  const starts = parsePsOutput(ps ?? "");
  return sessions.map((s) => ({ ...s, online: isAlive(s, starts) }));
}
