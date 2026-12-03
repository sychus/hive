import { execFile } from "node:child_process";
import { REASON, type ReasonCode } from "@hive/contracts";

export interface TerminalAdapter {
  /** Types `text` into the terminal session attached to `tty` and presses Enter. */
  send(tty: string, text: string): Promise<{ ok: true } | { ok: false; code: ReasonCode }>;
  /** Closes the one iTerm2 session (pane) attached to `tty`; never a whole window. */
  close(tty: string): Promise<"closed" | "not_found" | "error">;
}

const CLOSE_SCRIPT = `
on run argv
  set targetTty to item 1 of argv
  tell application "iTerm2"
    repeat with w in windows
      repeat with t in tabs of w
        repeat with s in sessions of t
          if tty of s is targetTty then
            close s
            return "closed"
          end if
        end repeat
      end repeat
    end repeat
  end tell
  return "not_found"
end run
`;

/**
 * The text travels as an argv item (`on run argv`), never interpolated into the script.
 * `newline NO` + a pause + a separate Enter: sending text and CR in one burst can be read
 * as a paste by the TUI, leaving the message unsent in the input box.
 */
const SCRIPT = `
on run argv
  set targetTty to item 1 of argv
  set msg to item 2 of argv
  tell application "iTerm2"
    repeat with w in windows
      repeat with t in tabs of w
        repeat with s in sessions of t
          if tty of s is targetTty then
            tell s to write text msg newline NO
            delay 0.15
            tell s to write text ""
            return "sent"
          end if
        end repeat
      end repeat
    end repeat
  end tell
  return "not_found"
end run
`;

export const itermAdapter: TerminalAdapter = {
  send(tty, text) {
    return new Promise((resolve) => {
      execFile("osascript", ["-e", SCRIPT, tty, text], { timeout: 10_000 }, (error, stdout) => {
        if (error) return resolve({ ok: false, code: REASON.ITERM_UNAVAILABLE });
        if (stdout.trim() !== "sent") return resolve({ ok: false, code: REASON.TAB_NOT_FOUND });
        resolve({ ok: true });
      });
    });
  },
  close(tty) {
    return new Promise((resolve) => {
      execFile("osascript", ["-e", CLOSE_SCRIPT, tty], { timeout: 10_000 }, (error, stdout) => {
        if (error) return resolve("error");
        resolve(stdout.trim() === "closed" ? "closed" : "not_found");
      });
    });
  },
};
