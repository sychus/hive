import { execFile } from "node:child_process";

export function run(cmd: string, args: string[], env?: NodeJS.ProcessEnv): Promise<string | null> {
  return new Promise((resolve) => {
    execFile(cmd, args, { timeout: 3000, env: { ...process.env, ...env } }, (error, stdout) => {
      // `ps -p` exits 1 when some pids are gone but still prints the live ones.
      if (error && !stdout) return resolve(null);
      resolve(stdout);
    });
  });
}
