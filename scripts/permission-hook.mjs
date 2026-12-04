#!/usr/bin/env node
/**
 * Hive PermissionRequest hook: lets you approve or deny a permission prompt from the Hive UI.
 *
 * Measured behavior this relies on (Claude Code 2.1.x):
 * - The terminal shows the same prompt WHILE this hook waits, so nobody is blocked.
 * - Answering in the terminal kills this hook (SIGTERM): whoever answers first wins.
 *
 * The one rule: it prints a decision ONLY when Hive returns an explicit "allow" or "deny"
 * for this request. Every other outcome (Hive not running, no auth file, timeout, bad
 * answer, signal) exits 0 with NO output, which leaves the normal prompt in place.
 *
 * Surviving a Hive restart: pending requests live in the server's memory, so a restart
 * (for example `tsx watch` reloading) drops them and cuts this hook's connection. Instead of
 * giving up, the hook re-reads hook-auth.json (the token changes on every start) and
 * registers the same request again, until its own deadline. The card simply reappears.
 */
import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";

const silent = () => process.exit(0);
process.on("SIGTERM", silent);
process.on("SIGINT", silent);
process.on("SIGHUP", silent);
process.on("uncaughtException", silent);
process.on("unhandledRejection", silent);

const dataDir = process.env.HIVE_DATA_DIR ?? join(homedir(), ".claude", "hive");
// Stay under the hook's 600 s timeout in settings.json, so we exit on our own terms.
const deadline = Date.now() + Number(process.env.HIVE_HOOK_DEADLINE_MS ?? 580_000);
const RETRY_MS = 1_000;

/** Port and token written by the Hive server at start (mode 0600), or null if Hive isn't up. */
function readAuth() {
  try {
    const { port, token } = JSON.parse(readFileSync(join(dataDir, "hook-auth.json"), "utf8"));
    return Number.isInteger(port) && typeof token === "string" ? { port, token } : null;
  } catch {
    return null;
  }
}

/**
 * One registration. Returns "allow" | "deny" for a click, null for an answer that means
 * "stop waiting" (server timeout, request gone), or "retry" when the server went away.
 */
async function ask(auth, body) {
  let res;
  try {
    res = await fetch(`http://127.0.0.1:${auth.port}/api/hook/permission`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-hive-token": auth.token },
      body,
      signal: AbortSignal.timeout(Math.max(1, deadline - Date.now())),
    });
  } catch (err) {
    // Our own deadline: done. Connection refused/reset: the server is restarting.
    return err?.name === "TimeoutError" ? null : "retry";
  }
  if (res.status === 401) return "retry"; // stale token from before a restart
  if (!res.ok) return null;
  const { decision } = await res.json().catch(() => ({ decision: null }));
  return decision === "allow" || decision === "deny" ? decision : null;
}

async function main() {
  let stdin = "";
  for await (const chunk of process.stdin) stdin += chunk;
  const input = JSON.parse(stdin);
  if (input.hook_event_name && input.hook_event_name !== "PermissionRequest") return;

  // No auth file at all → Hive isn't running now: don't hang around waiting for it.
  if (!readAuth()) return;
  const body = JSON.stringify({ session_id: input.session_id, tool_name: input.tool_name, tool_input: input.tool_input });

  while (Date.now() < deadline) {
    const auth = readAuth();
    const decision = auth ? await ask(auth, body) : "retry";
    if (decision === "allow") {
      process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: "PermissionRequest", decision: { behavior: "allow" } } }));
      return;
    }
    if (decision === "deny") {
      process.stdout.write(
        JSON.stringify({ hookSpecificOutput: { hookEventName: "PermissionRequest", decision: { behavior: "deny", message: "Denied from Hive" } } }),
      );
      return;
    }
    if (decision === null) return;
    await sleep(RETRY_MS);
  }
}

main().then(silent, silent);
