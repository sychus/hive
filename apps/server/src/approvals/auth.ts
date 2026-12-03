import { timingSafeEqual } from "node:crypto";
import { mkdir, rename, writeFile } from "node:fs/promises";
import { dirname } from "node:path";

/**
 * The hook → server channel. The hook sends no Origin (it isn't a browser), so the UI's
 * CSRF guard can't protect it. Instead: a random token created at every server start,
 * written to a file only this user can read (0600), sent by the hook in a header.
 */
export interface HookAuth {
  port: number;
  token: string;
}

export async function writeHookAuth(path: string, port: number, token: string): Promise<HookAuth> {
  const auth = { port, token };
  await mkdir(dirname(path), { recursive: true, mode: 0o700 });
  const tmp = `${path}.${process.pid}.tmp`;
  await writeFile(tmp, JSON.stringify(auth), { mode: 0o600 });
  await rename(tmp, path);
  return auth;
}

export const HOOK_GUARD = { OK: "ok", BROWSER: "browser", BAD_TOKEN: "bad_token", NOT_JSON: "not_json" } as const;
export type HookGuard = (typeof HOOK_GUARD)[keyof typeof HOOK_GUARD];

export function checkHookRequest(
  origin: string | undefined,
  token: string | undefined,
  contentType: string | undefined,
  expected: string,
): HookGuard {
  // Browsers always send Origin on POST; the hook never does.
  if (origin !== undefined) return HOOK_GUARD.BROWSER;
  if (!token || token.length !== expected.length) return HOOK_GUARD.BAD_TOKEN;
  if (!timingSafeEqual(Buffer.from(token), Buffer.from(expected))) return HOOK_GUARD.BAD_TOKEN;
  if (!contentType?.toLowerCase().startsWith("application/json")) return HOOK_GUARD.NOT_JSON;
  return HOOK_GUARD.OK;
}
