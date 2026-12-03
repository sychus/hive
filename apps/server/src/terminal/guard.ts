/**
 * Guard for the embedded terminal's WebSocket. This route hands out a real shell, so it is
 * stricter than every other route, on purpose:
 *
 * - A WebSocket upgrade is a GET, so the CSRF guard on writes (actions/guard.ts) never sees it,
 *   and browsers don't apply CORS to WebSockets. Any page you visit could open
 *   ws://127.0.0.1:4777/api/terminal with our allowed Host. The browser always sends Origin on
 *   an upgrade, so the Origin allowlist is what stops that.
 * - The Host must be literally loopback. This is separate from the app-wide Host allowlist on
 *   purpose: if Hive is ever made reachable beyond localhost (a tunnel, a proxy), the terminal
 *   stays closed until it gets real authentication.
 */
export const TERMINAL_GUARD = {
  OK: "ok",
  BAD_HOST: "bad_host",
  NO_ORIGIN: "no_origin",
  BAD_ORIGIN: "bad_origin",
} as const;
export type TerminalGuardResult = (typeof TERMINAL_GUARD)[keyof typeof TERMINAL_GUARD];

export function checkTerminalUpgrade(
  host: string | undefined,
  origin: string | undefined,
  port: number,
  allowed: Set<string>,
): TerminalGuardResult {
  if (host !== `127.0.0.1:${port}` && host !== `localhost:${port}`) return TERMINAL_GUARD.BAD_HOST;
  if (!origin) return TERMINAL_GUARD.NO_ORIGIN;
  if (!allowed.has(origin)) return TERMINAL_GUARD.BAD_ORIGIN;
  return TERMINAL_GUARD.OK;
}
