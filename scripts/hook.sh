#!/bin/bash
# Hive hook: appends one JSON line per Claude Code event to events.jsonl.
#
# Rules that keep it from ever hurting a session:
#   - ALWAYS exit 0 (exit 2 on Stop/UserPromptSubmit would block Claude).
#   - NEVER print to stdout (SessionStart/UserPromptSubmit stdout is injected into the model's context).
#   - Store only metadata: never prompt text, tool inputs or tool output.

DIR="${HIVE_DATA_DIR:-$HOME/.claude/hive}"
FILE="$DIR/events.jsonl"
mkdir -p "$DIR" 2>/dev/null

input=$(cat)
printf '%s' "$input" | jq -c '(now * 1000 | floor) as $ms | {
  at: (($ms / 1000 | floor | todate | sub("Z$"; "")) + "." + ("00" + ($ms % 1000 | tostring) | .[-3:]) + "Z"),
  event: .hook_event_name,
  session_id: .session_id,
  permission_mode: (.permission_mode // null),
  notification_type: (.notification_type // null),
  message: (if .hook_event_name == "Notification" then (.message // null) else null end),
  tool_name: (.tool_name // null),
  agent_id: (.agent_id // null),
  agent_type: (.agent_type // null)
}' >> "$FILE" 2>/dev/null

# Keep the log bounded (~5 MB). The server notices the file was replaced and re-reads it.
size=$(stat -f%z "$FILE" 2>/dev/null || echo 0)
if [ "$size" -gt 5000000 ]; then
  tail -n 2000 "$FILE" > "$FILE.tmp" 2>/dev/null && mv "$FILE.tmp" "$FILE"
fi

exit 0
