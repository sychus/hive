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
 * A server that stays unreachable for 30 s is treated as gone, not restarting.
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
// A restart takes a second or two. A server that stays unreachable this long is gone (crashed,
// stopped, a stale hook-auth.json): give up and leave the terminal prompt in charge.
const RECONNECT_MS = Number(process.env.HIVE_HOOK_RECONNECT_MS ?? 30_000);

/** Port and token written by the Hive server at start (mode 0600), or null if Hive isn't up. */
function readAuth() {
  try {
    const { port, token } = JSON.parse(readFileSync(join(dataDir, "hook-auth.json"), "utf8"));
    return Number.isInteger(port) && typeof token === "string" ? { port, token } : null;
  } catch {
    return null;
  }
}

/** A map of question text → chosen label(s), as the server validated it; anything else → null. */
function answersFrom(value) {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return null;
  const entries = Object.entries(value);
  return entries.length > 0 && entries.every(([, v]) => typeof v === "string") ? value : null;
}

/**
 * One registration. Returns { decision: "allow" | "deny", answers? } for a click, null for an
 * answer that means "stop waiting" (server timeout, request gone), or "retry" when the server
 * went away.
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
  const reply = await res.json().catch(() => null);
  const decision = reply?.decision;
  if (decision !== "allow" && decision !== "deny") return null;
  return { decision, answers: answersFrom(reply.answers) };
}

/**
 * The PermissionRequest output for a click. Answering AskUserQuestion = allow with the original
 * input plus an `answers` map (measured on Claude Code 2.1.336: Claude takes the hook's answers
 * and skips its own dialog). An allow for a question WITHOUT answers would let Claude go on
 * with no answer, so it is never printed: the terminal stays in charge instead.
 */
function outputFor(input, verdict) {
  if (verdict.decision === "deny") {
    return { hookSpecificOutput: { hookEventName: "PermissionRequest", decision: { behavior: "deny", message: "Denied from Hive" } } };
  }
  if (input.tool_name === "AskUserQuestion") {
    if (!verdict.answers) return null;
    const updatedInput = { ...input.tool_input, answers: verdict.answers };
    return { hookSpecificOutput: { hookEventName: "PermissionRequest", decision: { behavior: "allow", updatedInput } } };
  }
  return { hookSpecificOutput: { hookEventName: "PermissionRequest", decision: { behavior: "allow" } } };
}

async function main() {
  let stdin = "";
  for await (const chunk of process.stdin) stdin += chunk;
  const input = JSON.parse(stdin);
  if (input.hook_event_name && input.hook_event_name !== "PermissionRequest") return;

  // No auth file at all → Hive isn't running now: don't hang around waiting for it.
  if (!readAuth()) return;
  const body = JSON.stringify({ session_id: input.session_id, tool_name: input.tool_name, tool_input: input.tool_input });

  let unreachableSince = null;
  while (Date.now() < deadline) {
    const auth = readAuth();
    const verdict = auth ? await ask(auth, body) : "retry";
    if (verdict === "retry") {
      unreachableSince ??= Date.now();
      if (Date.now() - unreachableSince > RECONNECT_MS) return;
    } else {
      unreachableSince = null;
    }
    if (verdict === null) return;
    if (verdict !== "retry") {
      const out = outputFor(input, verdict);
      if (out) process.stdout.write(JSON.stringify(out));
      return;
    }
    await sleep(RETRY_MS);
  }
}

main().then(silent, silent);
