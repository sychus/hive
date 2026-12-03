/**
 * CSRF guard for every state-changing request.
 *
 * The Host allowlist does NOT protect POSTs: any page on any site can send a "simple"
 * POST (form or text/plain) to 127.0.0.1:4777 and the browser sets the Host header we allow.
 * The page can't read the response, but the side effect (typing into a session) happens.
 * So every write must carry an Origin we know AND a JSON content type, which forces a CORS
 * preflight that this server never answers.
 */
export function allowedOrigins(webPort: number, serverPort: number): Set<string> {
  return new Set([
    `http://127.0.0.1:${webPort}`,
    `http://localhost:${webPort}`,
    `http://127.0.0.1:${serverPort}`,
    `http://localhost:${serverPort}`,
  ]);
}

export const GUARD = {
  OK: "ok",
  NO_ORIGIN: "no_origin",
  BAD_ORIGIN: "bad_origin",
  NOT_JSON: "not_json",
} as const;
export type GuardResult = (typeof GUARD)[keyof typeof GUARD];

export function checkWrite(origin: string | undefined, contentType: string | undefined, allowed: Set<string>): GuardResult {
  if (!origin) return GUARD.NO_ORIGIN;
  if (!allowed.has(origin)) return GUARD.BAD_ORIGIN;
  if (!contentType?.toLowerCase().startsWith("application/json")) return GUARD.NOT_JSON;
  return GUARD.OK;
}
