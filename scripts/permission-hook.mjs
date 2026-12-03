#!/usr/bin/env node
/**
 * Hive PermissionRequest hook: lets you approve or deny a permission prompt from the Hive UI.
 *
 * Measured behavior this relies on (Claude Code 2.1.x):
 * - The terminal shows the same prompt WHILE this hook waits, so nobody is blocked.
 * - Answering in the terminal kills this hook (SIGTERM): whoever answers first wins.
 *
 * The one rule: it prints a decision ONLY when Hive returns an explicit "allow" or "deny"
 * for this request. Every other outcome (Hive not running, no auth file, timeout, network
 * error, bad answer, signal) exits 0 with NO output, which leaves the normal prompt in place.
 */
import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

const silent = () => process.exit(0);
process.on("SIGTERM", silent);
process.on("SIGINT", silent);
process.on("SIGHUP", silent);
process.on("uncaughtException", silent);
process.on("unhandledRejection", silent);

const dataDir = process.env.HIVE_DATA_DIR ?? join(homedir(), ".claude", "hive");

async function main() {
  let stdin = "";
  for await (const chunk of process.stdin) stdin += chunk;
  const input = JSON.parse(stdin);
  if (input.hook_event_name && input.hook_event_name !== "PermissionRequest") return;

  // Written by the Hive server at start (mode 0600). No file → Hive isn't running → stay silent.
  const { port, token } = JSON.parse(readFileSync(join(dataDir, "hook-auth.json"), "utf8"));
  if (!Number.isInteger(port) || typeof token !== "string") return;

  const res = await fetch(`http://127.0.0.1:${port}/api/hook/permission`, {
    method: "POST",
    headers: { "content-type": "application/json", "x-hive-token": token },
    body: JSON.stringify({ session_id: input.session_id, tool_name: input.tool_name, tool_input: input.tool_input }),
  });
  if (!res.ok) return;
  const { decision } = await res.json();

  if (decision === "allow") {
    process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: "PermissionRequest", decision: { behavior: "allow" } } }));
  } else if (decision === "deny") {
    process.stdout.write(
      JSON.stringify({ hookSpecificOutput: { hookEventName: "PermissionRequest", decision: { behavior: "deny", message: "Denied from Hive" } } }),
    );
  }
}

main().then(silent, silent);
