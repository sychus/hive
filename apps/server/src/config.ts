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
  /** A busy session with no transcript activity (main or subagents) for this long shows as stalled. */
  stallMs: Number(process.env.HIVE_STALL_MS ?? 20 * 60_000),
  threadLimit: 40,
  /**
   * How long a permission request waits for a click in Hive. The terminal shows the same
   * prompt meanwhile (measured), and answering there ends the wait at once, so this can be long.
   * Must stay under the hook's own timeout (see scripts/install.mjs).
   */
  approvalWaitMs: Number(process.env.HIVE_APPROVAL_WAIT_MS ?? 590_000),
  eventsLimit: 60,
  terminal: {
    /** "tmux" (default when tmux 3.2+ is installed): shells survive restarts. "shell": a plain login shell. */
    backend: process.env.HIVE_TERMINAL_BACKEND === "shell" ? "shell" : "tmux",
    /** Hive's own tmux socket (tmux -L <socket>), never your default one. */
    tmuxSocket: process.env.HIVE_TMUX_SOCKET ?? "hive",
    tmuxConf: join(repoRoot, "scripts", "tmux", "hive.conf"),
  },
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
    hookAuthFile: join(dataDir, "hook-auth.json"),
    hiddenFile: join(dataDir, "hidden.json"),
    watchedFile: join(dataDir, "watched.json"),
    ticketsFile: join(dataDir, "tickets.json"),
    /** Files attached to messages, one folder per session. Pruned after a week. */
    uploadsDir: join(dataDir, "uploads"),
    /** The user's own settings (ticket prefixes and link). Re-read when it changes. */
    configFile: join(dataDir, "config.json"),
  },
} as const;

/** Absolute path of this checkout's hook script: hooks count as installed when settings point at it. */
export const HOOK_MARKER = join(repoRoot, "scripts", "hook.sh");
export const TEE_MARKER = join(repoRoot, "scripts", "statusline-tee.sh");
