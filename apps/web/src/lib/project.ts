import type { SessionView } from "@hive/contracts";
import { shortPath } from "./format";

/** "my-app · feat/login" inside a repo; just the path ("~") outside one. */
export function projectLabel(s: SessionView): string {
  if (!s.git.repoRoot) return shortPath(s.cwd);
  return s.git.branch ? `${s.git.repoName} · ${s.git.branch}` : s.git.repoName;
}
