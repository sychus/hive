import { chmodSync, existsSync, statSync } from "node:fs";
import { createRequire } from "node:module";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { spawn } from "node-pty";
import { config } from "../config.ts";
import { shellEnv, type SpawnPty } from "./manager.ts";
import { DEFAULT_TAB, attachArgs, killSession, supportedVersion, tmuxVersion } from "./tmux.ts";

/**
 * node-pty 1.1.0 ships its macOS prebuilt spawn-helper without the exec bit, and its
 * postinstall doesn't fix it, so every spawn fails with "posix_spawnp failed". Fix it once
 * at startup instead of asking everyone who clones Hive to chmod by hand.
 */
function ensureSpawnHelperExecutable(): void {
  const root = dirname(dirname(createRequire(import.meta.url).resolve("node-pty")));
  const candidates = [
    join(root, "prebuilds", `${process.platform}-${process.arch}`, "spawn-helper"),
    join(root, "build", "Release", "spawn-helper"),
  ];
  for (const helper of candidates) {
    if (!existsSync(helper)) continue;
    if ((statSync(helper).mode & 0o111) === 0) chmodSync(helper, 0o755);
  }
}

export type TerminalBackend = "tmux" | "shell";

/** tmux when asked for (the default) AND a tmux 3.2+ is installed; a plain shell otherwise. */
export function resolveBackend(): TerminalBackend {
  if (config.terminal.backend !== "tmux") return "shell";
  return supportedVersion(tmuxVersion()) ? "tmux" : "shell";
}

/**
 * The process behind each terminal tab, started in your home directory with your environment.
 * - tmux: a client of Hive's own tmux session, so the shell outlives the connection.
 * - shell: a login shell, the same one iTerm2 would give you, that ends with the connection.
 */
export function nodePtySpawn(backend: TerminalBackend): SpawnPty {
  ensureSpawnHelperExecutable();
  const shell = process.env.SHELL || "/bin/zsh";
  const target = { socket: config.terminal.tmuxSocket, conf: config.terminal.tmuxConf };
  return (cols, rows, opts = {}) => {
    const tab = opts.tab ?? DEFAULT_TAB;
    if (backend === "tmux" && opts.fresh) killSession(target, tab);
    const [file, args] = backend === "tmux" ? ["tmux", attachArgs(target, homedir(), tab)] : [shell, ["-l"]];
    return spawn(file, args, {
      name: "xterm-256color",
      cols,
      rows,
      cwd: homedir(),
      env: shellEnv(process.env),
    });
  };
}
