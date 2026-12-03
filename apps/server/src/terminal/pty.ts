import { chmodSync, existsSync, statSync } from "node:fs";
import { createRequire } from "node:module";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { spawn } from "node-pty";
import { shellEnv, type SpawnPty } from "./manager.ts";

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

/** A login shell in your home directory: the same shell iTerm2 would give you. */
export function nodePtySpawn(): SpawnPty {
  ensureSpawnHelperExecutable();
  const shell = process.env.SHELL || "/bin/zsh";
  return (cols, rows) =>
    spawn(shell, ["-l"], {
      name: "xterm-256color",
      cols,
      rows,
      cwd: homedir(),
      env: shellEnv(process.env),
    });
}
