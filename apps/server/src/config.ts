import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const claudeDir = process.env.HIVE_CLAUDE_DIR ?? join(homedir(), ".claude");
const dataDir = process.env.HIVE_DATA_DIR ?? join(claudeDir, "hive");
const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");

export const config = {
  /** v1 is localhost-only. Never change this to 0.0.0.0. */
  host: "127.0.0.1",
  port: Number(process.env.HIVE_PORT ?? 4777),
  /** The Vite dev server: its origin is the only browser origin allowed to write. */
  webPort: Number(process.env.HIVE_WEB_PORT ?? 5173),
  pollMs: 1500,
  /** A subagent whose transcript was written within this window counts as running. */
  agentActiveWindowMs: 120_000,
  threadLimit: 40,
  eventsLimit: 60,
  paths: {
    claudeDir,
    sessionsDir: join(claudeDir, "sessions"),
    projectsDir: join(claudeDir, "projects"),
    settingsFile: join(claudeDir, "settings.json"),
    dataDir,
    eventsFile: join(dataDir, "events.jsonl"),
    statuslineDir: join(dataDir, "statusline"),
    acksFile: join(dataDir, "acks.json"),
    auditFile: join(dataDir, "audit.jsonl"),
  },
} as const;

/** Absolute path of this checkout's hook script: hooks count as installed when settings point at it. */
export const HOOK_MARKER = join(repoRoot, "scripts", "hook.sh");
export const TEE_MARKER = join(repoRoot, "scripts", "statusline-tee.sh");
