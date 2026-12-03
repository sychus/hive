#!/bin/bash
# Called in the background from ~/.claude/statusline.sh with the status line JSON on stdin.
# Saves the documented plan-limit fields (rate_limits.five_hour / seven_day) and Claude Code's
# own cost figure, one file per session, written atomically (tmp + mv).
# The server merges them: a record without rate_limits never erases older good data.

DIR="${HIVE_DATA_DIR:-$HOME/.claude/hive}/statusline"
input=$(cat)

sid=$(printf '%s' "$input" | jq -r '.session_id // empty' 2>/dev/null)
[ -z "$sid" ] && exit 0
# The session id becomes a file name: allow only safe characters.
case "$sid" in *[!A-Za-z0-9-]*) exit 0 ;; esac

mkdir -p "$DIR" 2>/dev/null
tmp="$DIR/.$sid.$$"
printf '%s' "$input" | jq -c --argjson at "$(date +%s)" '{
  at: $at,
  session_id: .session_id,
  cost_usd: (.cost.total_cost_usd // null),
  rate_limits: (.rate_limits // null)
}' > "$tmp" 2>/dev/null && mv "$tmp" "$DIR/$sid.json"
rm -f "$tmp" 2>/dev/null
exit 0
