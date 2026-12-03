import { basename } from "node:path";
import type { GitInfo } from "@hive/contracts";
import { run } from "../shared/exec.ts";

const TTL_MS = 30_000;
const cache = new Map<string, { at: number; info: GitInfo }>();

export function parseGitOutput(cwd: string, output: string | null): GitInfo {
  const [root, branch] = (output ?? "").split("\n").map((l) => l.trim());
  if (!root) return { repoName: basename(cwd) || cwd, repoRoot: null, branch: null };
  return { repoName: basename(root), repoRoot: root, branch: branch && branch !== "HEAD" ? branch : null };
}

export async function gitInfo(cwd: string): Promise<GitInfo> {
  const hit = cache.get(cwd);
  if (hit && Date.now() - hit.at < TTL_MS) return hit.info;
  const out = await run("git", ["-C", cwd, "rev-parse", "--show-toplevel", "--abbrev-ref", "HEAD"]);
  const info = parseGitOutput(cwd, out);
  cache.set(cwd, { at: Date.now(), info });
  return info;
}
