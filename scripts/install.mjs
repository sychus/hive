#!/usr/bin/env node
/**
 * Installs the two integrations the Hive needs, into config that EVERY
 * Claude Code session shares:
 *   1. hooks in ~/.claude/settings.json → scripts/hook.sh (merged, existing hooks kept)
 *   2. one background line in ~/.claude/statusline.sh → scripts/statusline-tee.sh
 *
 * Default is a dry run that prints the diff. Nothing is written without --apply.
 *   node scripts/install.mjs            # show the diff
 *   node scripts/install.mjs --apply    # back up both files, then write
 *   node scripts/install.mjs --uninstall [--apply]
 */
import { execFileSync } from "node:child_process";
import { chmodSync, copyFileSync, existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const apply = process.argv.includes("--apply");
const uninstall = process.argv.includes("--uninstall");

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const claudeDir = process.env.HIVE_CLAUDE_DIR ?? join(homedir(), ".claude");
const settingsPath = join(claudeDir, "settings.json");
const statuslinePath = join(claudeDir, "statusline.sh");
const hookScript = join(root, "scripts", "hook.sh");
const permissionScript = join(root, "scripts", "permission-hook.mjs");
// Hooks don't load your shell profile, so the command names node by absolute path. Prefer the
// PATH entry (e.g. /opt/homebrew/bin/node, a symlink that survives upgrades) over
// process.execPath, which resolves to a versioned directory that an upgrade deletes.
function stableNodePath() {
  try {
    const found = execFileSync("/bin/sh", ["-c", "command -v node"], { encoding: "utf8" }).trim();
    if (found.startsWith("/")) return found;
  } catch {
    // fall through
  }
  return process.execPath;
}
const PERMISSION_COMMAND = `"${stableNodePath()}" "${permissionScript}"`;
// Longer than the server's approval wait (590 s), so the server always answers first.
const PERMISSION_TIMEOUT_S = 600;
const teeScript = join(root, "scripts", "statusline-tee.sh");

// PreToolUse only for AskUserQuestion and ExitPlanMode: the only signals that a question or a
// plan approval is waiting (no Notification fires for them). The matcher keeps the hook off
// every other tool call.
// PermissionRequest fires as soon as a permission prompt appears (Notification waits ~6 s).
const HOOK_EVENTS = [
  { event: "SessionStart" },
  { event: "UserPromptSubmit" },
  { event: "Notification" },
  { event: "PermissionRequest" },
  { event: "PreToolUse", matcher: "AskUserQuestion|ExitPlanMode" },
  { event: "Stop" },
  { event: "SubagentStop" },
];
const HOOK_COMMAND = `bash ${hookScript}`;
const BEGIN = "# >>> hive >>>";
const END = "# <<< hive <<<";
const TEE_BLOCK = `${BEGIN}\nprintf '%s' "$input" | bash "${teeScript}" >/dev/null 2>&1 &\n${END}`;
// Blocks written by earlier versions (project was called "command-center"): removed on reinstall/uninstall.
const BLOCK_PATTERNS = [
  /\n?# >>> hive >>>[\s\S]*?# <<< hive <<</g,
  /\n?# >>> command-center >>>[\s\S]*?# <<< command-center <<</g,
];

function isOurs(group) {
  return (
    Array.isArray(group?.hooks) &&
    group.hooks.some((h) => {
      const cmd = String(h.command ?? "");
      return (
        cmd.includes(hookScript) ||
        cmd.includes(permissionScript) ||
        /(command-center|hive)[^"]*\/scripts\/(hook\.sh|permission-hook\.mjs)/.test(cmd)
      );
    })
  );
}

function nextSettings(text) {
  const settings = JSON.parse(text);
  settings.hooks ??= {};
  for (const { event, matcher } of HOOK_EVENTS) {
    const groups = (settings.hooks[event] ?? []).filter((g) => !isOurs(g));
    const hooks = [{ type: "command", command: HOOK_COMMAND, timeout: 5 }];
    if (!uninstall) groups.push(matcher ? { matcher, hooks } : { hooks });
    if (!uninstall && event === "PermissionRequest") {
      groups.push({ hooks: [{ type: "command", command: PERMISSION_COMMAND, timeout: PERMISSION_TIMEOUT_S }] });
    }
    if (groups.length > 0) settings.hooks[event] = groups;
    else delete settings.hooks[event];
  }
  return `${JSON.stringify(settings, null, 2)}\n`;
}

function nextStatusline(text) {
  const withoutBlock = BLOCK_PATTERNS.reduce((t, re) => t.replace(re, ""), text);
  if (uninstall) return withoutBlock;
  const anchor = /^input=\$\(cat\)\s*$/m;
  if (!anchor.test(withoutBlock)) {
    throw new Error(`No encontré la línea 'input=$(cat)' en ${statuslinePath}. No toco el status line.`);
  }
  return withoutBlock.replace(anchor, (line) => `${line}\n${TEE_BLOCK}`);
}

function diff(label, before, after) {
  if (before === after) {
    console.log(`\n=== ${label}: sin cambios`);
    return;
  }
  const dir = mkdtempSync(join(tmpdir(), "hive-install-"));
  const a = join(dir, "actual");
  const b = join(dir, "propuesto");
  writeFileSync(a, before);
  writeFileSync(b, after);
  console.log(`\n=== ${label}`);
  try {
    execFileSync("git", ["--no-pager", "diff", "--no-index", "--color=always", a, b], { stdio: "inherit" });
  } catch {
    // git diff exits 1 when files differ; the diff was already printed.
  }
}

const changes = [
  { label: settingsPath, path: settingsPath, before: readFileSync(settingsPath, "utf8"), next: nextSettings },
  { label: statuslinePath, path: statuslinePath, before: existsSync(statuslinePath) ? readFileSync(statuslinePath, "utf8") : null, next: nextStatusline },
];

for (const c of changes) {
  if (c.before === null) {
    console.log(`\n=== ${c.label}: no existe, se omite`);
    continue;
  }
  c.after = c.next(c.before);
  diff(c.label, c.before, c.after);
}

if (!apply) {
  console.log("\nDry run: no se escribió nada. Corré con --apply para aplicar (hace backup de ambos archivos).");
  process.exit(0);
}

const stamp = new Date().toISOString().replace(/[:.]/g, "-");
for (const c of changes) {
  if (c.before === null || c.after === c.before) continue;
  const backup = `${c.path}.bak-hive-${stamp}`;
  copyFileSync(c.path, backup);
  writeFileSync(c.path, c.after);
  console.log(`✓ ${c.path} (backup: ${backup})`);
}
for (const script of [hookScript, teeScript]) chmodSync(script, 0o755);
console.log("\nListo. Las sesiones nuevas toman los hooks; las abiertas pueden necesitar reiniciarse.");
