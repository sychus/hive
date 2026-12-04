<div align="center">

<img src="docs/logo.svg" width="88" alt="Hive logo">

# Hive

**Observability and control for your Claude Code agents.**<br>
See every session, every subagent and every decision waiting on you, in one local panel.

[![License: MIT](https://img.shields.io/badge/license-MIT-8b5cf6)](LICENSE)
![Platform: macOS](https://img.shields.io/badge/platform-macOS-38bdf8)
![Node 22+](https://img.shields.io/badge/node-22%2B-22c55e)
![Runs on localhost](https://img.shields.io/badge/runs%20on-localhost%20only-f59e0b)
[![PRs welcome](https://img.shields.io/badge/PRs-welcome-ec4899)](CONTRIBUTING.md)

[Quick start](#try-it-in-30-seconds) ·
[Features](#what-you-get) ·
[How it works](#how-it-works) ·
[Security](#security-model) ·
[Roadmap](#roadmap) ·
[Contributing](#contributing)

</div>

https://github.com/user-attachments/assets/d117a015-3885-4e9e-b25d-c7b26f75f093

## Why Hive

Running AI agents in parallel is easy. Keeping up with them is not. With several Claude Code
sessions open, each with its own subagents, one of them is always waiting on you for a
permission you didn't see.

Hive shows every session in one place: which project it is on, whether it is working, idle or
waiting for your approval, its subagents, tokens and estimated cost, and your plan limits. When
an agent needs you, it comes first, and you can approve, deny or answer it right from the panel.
It all runs on your machine and never calls Claude's API.

## Try it in 30 seconds

No Claude Code session needed: demo mode serves invented sessions that keep moving.

```bash
pnpm install
pnpm demo         # open http://127.0.0.1:5174
```

## What you get

- **"Need you" first.** Sessions waiting for a permission or an answer jump to the top, with
  the exact command they want to run. A finished turn shows as a calm state, not an alarm.
- **Approve or deny from the panel.** A permission prompt shows up as a card with the full
  command and **Approve** / **Deny** buttons. The terminal shows the same prompt at the same
  time; whichever you answer first wins.
- **Every session at a glance.** Project and branch, working or idle, online or closed,
  permission mode (auto, plan, accept edits), and whether Remote Control is on.
- **Which ticket each session is on.** A chip in the list and a row in the status card: the
  latest ticket you typed in that session (`ATS-847`), else the one in its git branch. Pin the
  right one by hand when Hive can't tell. Which prefixes count and where a key links to are
  yours to set in `~/.claude/hive/config.json` (see [Ticket tracking](#ticket-tracking)).
- **Subagents.** Which ones are working right now, which finished, and what each one costs.
  Each subagent's prompts are tracked on their own: two background agents asking at once give
  two cards, and one finishing never hides the other's pending prompt. A session whose main
  agent stopped while its background agents still work shows as working, not finished.
- **No progress lately.** A busy session with nothing new in any transcript for 20 minutes
  joins "Need you", so a hung session gets a look too (`HIVE_STALL_MS` changes the window).
- **Usage and cost.** Tokens per session and an API-equivalent cost estimate, including
  subagents and advisor calls, within a few percent of Claude Code's own figure.
- **Plan limits.** Your 5-hour and weekly usage with reset times, straight from Claude Code.
- **Desktop notifications, per session.** Tick the bell on the sessions that matter and get a
  native macOS notification when one needs your approval, asks you a question, finishes its
  turn or ends. Click it and Hive opens on that session. Works with the Hive page closed;
  only the server has to run.
- **Delete a session.** A trash button on each session, GitHub style: type the session's name
  to confirm. It stops the Claude Code process and closes its iTerm2 tab; the conversation
  stays on disk, resumable with `claude --resume <id>`.
- **Answer questions from the panel.** When Claude asks you something (`AskUserQuestion`), the
  card shows each question with its options, single or multiple choice. The terminal shows the
  same question; whichever is answered first wins.
- **Message a session.** Type into a session's terminal from the panel, with guards that
  refuse whenever the text could answer a dialog or run in a shell.
- **Embedded terminal that keeps running.** A real shell on this Mac in the Terminal tab, next
  to the live hook feed. It runs in Hive's own tmux, so closing the page or restarting Hive
  doesn't end it: the view reconnects by itself and everything is where you left it. Select
  text with the mouse to copy it (Option+drag for a plain selection). Reach the same shell from
  any terminal with `tmux -L hive attach`. "Restart shell" ends what runs in it, after a second
  click. Without tmux 3.2+, it falls back to a plain login shell that ends with the page.
- **Terminal tabs.** As many shells as you want, side by side: run `claude` in one and keep
  working in another. Each tab is titled by what runs in it ("claude · hive") and keeps running
  when you switch away. Closing a tab that runs something takes a second click. From iTerm,
  `tmux -L hive ls` lists them and `tmux -L hive attach -t <tab>` opens one.
- **Live.** Updates stream in; the page recovers on its own if the server restarts.

| A session working with two agents in parallel | A finished turn, ready to review |
|---|---|
| ![Session working with two subagents](docs/screenshots/agents-working.jpg) | ![Session that finished its turn](docs/screenshots/finished-turn.jpg) |
| **A question from Claude, answered from the panel** | **The embedded terminal, with tabs that keep running** |
| ![Question card with single and multiple choice options](docs/screenshots/question.jpg) | ![Embedded terminal with two tabs, the test suite green](docs/screenshots/terminal.jpg) |

## How it works

Hive never talks to Claude's API and never changes how Claude Code runs. It reads what
Claude Code already writes on your disk, plus two small integrations you install yourself.

```mermaid
flowchart LR
  CC["Claude Code sessions"] -->|"session files and transcripts"| FS["~/.claude"]
  CC -->|"hooks"| HK["scripts/hook.sh"]
  CC -->|"status line JSON"| SL["scripts/statusline-tee.sh"]
  HK --> DATA["~/.claude/hive"]
  SL --> DATA
  FS --> SRV["Hive server on 127.0.0.1"]
  DATA --> SRV
  SRV -->|"live stream"| UI["Hive web UI"]
  UI -->|"send message"| SRV
  SRV -->|"AppleScript"| IT["iTerm2 tab of the session"]
```

1. **Sessions.** Each running Claude Code writes `~/.claude/sessions/<pid>.json`. Hive checks the
   process is alive and started when the file says, so a reused pid never shows as your session.
2. **Transcripts.** Hive tails each session's transcript incrementally (only new bytes) for the
   conversation, the tools used and token usage, and reads subagent transcripts next to it.
3. **Hooks.** A permission prompt, a question or a finished turn arrives as a hook event. That is
   how Hive knows a session is waiting on *you*, which the session file alone can't tell.
4. **Status line.** Claude Code hands your plan limits to the status line script; a one-line
   addition saves them for Hive.
5. **Server and UI.** A small Node server merges all of it into one snapshot and streams it to
   the browser over Server-Sent Events.

> **Unofficial.** Hive is a community project, not a product of Anthropic. It reads files
> Claude Code writes on disk (`~/.claude/sessions`, the session transcripts) whose format is
> not a documented interface, so a Claude Code update can break it. Hooks and the status line
> JSON it uses are documented.

## Requirements

- macOS (process checks use BSD `ps`; sending messages uses iTerm2 AppleScript)
- [iTerm2](https://iterm2.com), only for sending messages to sessions
- Node.js 22+, [pnpm](https://pnpm.io), [jq](https://jqlang.github.io/jq/)
- Claude Code. Plan limits appear only for claude.ai Pro, Max and Ultra plans.
- [terminal-notifier](https://github.com/julienXX/terminal-notifier) (optional), for desktop
  notifications. See [Desktop notifications](#desktop-notifications).
- [tmux](https://github.com/tmux/tmux) 3.2+ (optional, recommended: `brew install tmux`), so
  the embedded terminal survives a closed page and a Hive restart. Hive runs it on its own
  socket with its own config (`scripts/tmux/hive.conf`); your `~/.tmux.conf` and your tmux
  sessions are never touched. `HIVE_TERMINAL_BACKEND=shell` turns it off.

## Install

```bash
git clone https://github.com/sychus/hive.git
cd hive
pnpm install
pnpm install-integrations              # shows what it would change; nothing is written
node scripts/install.mjs --apply       # installs hooks + status line line, with backups
pnpm start                             # open http://127.0.0.1:5173
```

Sessions started before the install pick up the hooks after their next prompt, or after a restart.

Use `pnpm start` for everyday use. `pnpm dev` reloads the server whenever a file in the repo
changes (a `git pull`, a branch switch), which is meant for working on Hive itself.

To send messages, macOS asks once for permission to let your terminal control iTerm2
(System Settings → Privacy & Security → Automation).

## Desktop notifications

Hive sends them with `terminal-notifier`, a small app macOS treats like any other:

```bash
brew install terminal-notifier
open "$(brew --prefix terminal-notifier)/terminal-notifier.app"   # registers it with macOS once
```

Then turn it on in **System Settings → Notifications → terminal-notifier → Allow
notifications**. Tick the bell on a session in Hive and you're set.

Without `terminal-notifier`, Hive falls back to `osascript`. On recent macOS those
notifications are often dropped silently when they come from a terminal, which is why
`terminal-notifier` is the recommended path.

## Ticket tracking

Hive reads the ticket keys you type in a session's prompts (never what tools looked up, never
the "continued from a previous conversation" recap) and shows the latest one. Tell it which
prefixes count and where a key links to in `~/.claude/hive/config.json`:

```json
{
  "tickets": {
    "prefixes": ["ATS", "CAT5"],
    "url": "https://your-company.atlassian.net/browse/{key}"
  }
}
```

Both are optional. Without `prefixes`, any `ABC-123` counts except shapes that never are
tickets (`UTF-8`, `SHA-256`...). Without `url`, keys aren't links. Changes apply on the next
refresh, no restart. A ticket pinned by hand in the status card always wins.

## Development

```bash
pnpm dev          # like pnpm start, but the server reloads on every change (API 4777, UI 5173)
pnpm demo         # demo data, API on 4778, UI on 5174
pnpm test         # server tests (synthetic fixtures only)
pnpm typecheck
```

`apps/server` (Hono, Node) reads and merges the data, `apps/web` (React 19, Vite, Tailwind 4)
renders it, and `packages/contracts` holds the types they share.

## Integrations in detail

Two integrations feed Hive what the session files can't. Both edit config that **every**
Claude Code session on the machine shares, so the installer is a dry run by default:

```bash
pnpm install-integrations              # prints the diff, writes nothing
node scripts/install.mjs --apply       # backs up both files, then writes
node scripts/install.mjs --uninstall --apply
```

| What | Where | Why |
|---|---|---|
| Hooks `SessionStart`, `UserPromptSubmit`, `Notification`, `PermissionRequest`, `PreToolUse` (only `AskUserQuestion` and `ExitPlanMode`), `Stop`, `SubagentStop` → `scripts/hook.sh` | `~/.claude/settings.json`, merged: existing hooks are kept | "idle" alone can't tell "finished" from "waiting for your approval" |
| A second `PermissionRequest` hook → `scripts/permission-hook.mjs` (timeout 600 s) | `~/.claude/settings.json` | Waits for your click in Hive and returns `allow` or `deny` |
| One background line after `input=$(cat)` → `scripts/statusline-tee.sh` | `~/.claude/statusline.sh` | Plan limits (`rate_limits`) are only available in the status line JSON |

`hook.sh` always exits 0, prints nothing and stores metadata only: event name, session id,
notification type, tool name. It never stores prompt text, tool input or tool output.

`permission-hook.mjs` sends the request to the local Hive server and waits for your click.
It prints a decision **only** when you clicked Approve or Deny for that exact request. If
Hive isn't running, the wait times out, anything fails, or you answer in the terminal first
(Claude Code then stops the hook), it exits silently and the normal prompt stays in charge.
If the Hive server restarts while a prompt is waiting, the hook reconnects with the new token
and registers the request again, so the card comes back instead of the prompt being lost.

If you move or rename the checkout, run the installer again: the hooks point at its path.

## Security model

Hive can type into your terminals, so it is built to be reachable only by you, on this machine.

- **Localhost only.** The server binds `127.0.0.1`, never `0.0.0.0`.
- **DNS rebinding.** Requests whose `Host` is not `127.0.0.1:<port>` or `localhost:<port>` get 403.
- **Cross-site requests.** No CORS headers are ever sent. Every write needs an `Origin` from
  Hive's own UI and `Content-Type: application/json`. A page on another site can't make a
  "simple" POST that triggers an action.
- **Approvals.** The hook talks to the server with a random token created at every start and
  stored in `~/.claude/hive/hook-auth.json` (mode 0600). That endpoint refuses any request that
  carries an `Origin` header, so no web page can reach it. A click only counts for that exact,
  still-pending request; anything else gets 409. Every request and click is in the audit log.
- **Sending a message is refused when** the session is closed (the text would run in the
  shell), claude is not the foreground process of its terminal, a permission prompt or a
  question is open (the text could answer it), or the session hasn't loaded the hooks yet
  (Hive couldn't see such a dialog).
- **The text is made inert.** Control characters are removed, newlines collapse to spaces, a
  leading `!` (shell mode) or `/` (slash commands such as `/clear`) is refused, and the text reaches AppleScript as an
  argument, never inside the script.
- **Audit.** Every action, sent or refused, is appended to `~/.claude/hive/audit.jsonl`
  with the message length, never its text.
- **Deleting a session** re-checks everything at click time: the typed name must match (on the
  server, not only in the UI), the process must be alive with the recorded start time (so a
  reused pid is never hit) and must be `claude`. It sends SIGTERM, escalating to SIGKILL only
  if the same process is still running after 5 s. The tab is closed only if nothing but a shell
  is left in it. Transcripts are never deleted.
- **The embedded terminal is a real shell**, so its WebSocket (`/api/terminal`) is the most
  guarded route. Browsers apply neither CORS nor the write guard to a WebSocket upgrade, so it
  checks the `Origin` itself: only Hive's own UI gets a shell, never another site you have open.
  Its `Host` must be literally `127.0.0.1:<port>` or `localhost:<port>`, separately from the
  rest of the server, so the terminal stays closed if Hive is ever put behind a tunnel or proxy
  without authentication. At most 4 connections at once; each one is hung up (SIGHUP) when its
  page closes, and all of them when the server stops. With tmux that only detaches: the shell
  keeps running in Hive's tmux session (`tmux -L hive`), reachable only by your user through
  tmux's own socket permissions. Clipboard writes from the shell (OSC 52) are accepted; requests
  to READ your clipboard are ignored. Opening, restarting and closing are in the audit log,
  keystrokes never are. Demo mode has no terminal at all.
- **Secrets.** Hive never reads `*.key` files or `~/.claude/api-key`.
- **No outside requests.** Fonts are bundled; the UI talks only to the local server.

Not covered yet: remote access. Do not expose Hive beyond localhost (port forwarding,
tunnels, `0.0.0.0`). Remote access is planned behind a private network and mandatory
authentication.

## Where the data comes from

| Shown | Source | Confidence |
|---|---|---|
| Sessions, online/offline | `~/.claude/sessions/<pid>.json` and the process start time (guards against pid reuse) | undocumented format |
| Working / idle | `status` in the session file | undocumented format |
| Waiting on you | hook events | documented |
| Remote Control | `bridgeSessionId` in the session file | inferred |
| Permission mode | last `permission-mode` line of the transcript | undocumented format |
| Tokens, estimated cost | transcript `usage`, deduplicated by message id, plus subagent transcripts and advisor calls | estimate at API list prices |
| Plan limits | `rate_limits` in the status line JSON | documented |

The cost is what the same usage would cost through the API. On a subscription plan you are not
billed that amount. Measured against Claude Code's own figure it lands within a few percent.

## Roadmap

- [x] Read-only view of sessions, agents, usage and plan limits
- [x] Send a message to a session, mark a finished turn as reviewed
- [x] Approve or deny permission prompts from the panel
- [x] Answer `AskUserQuestion` questions from the panel
- [ ] Approve or send back plans from the panel
- [x] Desktop notifications, per session
- [ ] Linux support (tmux, notify-send)
- [ ] Restart or resume a session in its terminal (iTerm2, tmux or Hive's own)
- [x] Embedded terminal
- [ ] Remote access over a private network, with mandatory authentication

## Contributing

Issues, ideas and pull requests are welcome, especially from people running agents in parallel
and from Linux users (Linux support is next on the roadmap). Start with
[CONTRIBUTING.md](CONTRIBUTING.md); `pnpm demo` gets you a running UI without any Claude Code
session.

## License

[MIT](LICENSE). Hive is an unofficial community project, not affiliated with or endorsed by
Anthropic.
