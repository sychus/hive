/** The slice of a node-pty process the terminal uses (lets tests inject a fake). */
export interface PtyLike {
  readonly pid: number;
  onData(listener: (data: string) => void): { dispose(): void };
  onExit(listener: (e: { exitCode: number; signal?: number }) => void): { dispose(): void };
  write(data: string): void;
  resize(cols: number, rows: number): void;
  kill(signal?: string): void;
}

export interface SpawnOptions {
  /** End what runs in the shell and start over ("Restart shell"). Only meaningful with tmux. */
  fresh?: boolean;
  /** Which tab (tmux session) to attach to; tmux backend only. */
  tab?: string;
}

export type SpawnPty = (cols: number, rows: number, opts?: SpawnOptions) => PtyLike;

/**
 * Owns every terminal connection the panel opened. Each lives exactly as long as its
 * WebSocket: closing the tab or the connection hangs it up, and stopping the server hangs up
 * all of them. With the tmux backend a hang-up only detaches a tmux client: the shell and
 * what runs in it stay in Hive's tmux session for the next attach. With the plain shell
 * backend the hang-up ends the shell, so no orphan is ever left behind.
 */
export class TerminalManager {
  private readonly live = new Set<PtyLike>();

  constructor(
    private readonly spawn: SpawnPty,
    private readonly max = 8,
  ) {}

  get count(): number {
    return this.live.size;
  }

  /** null when the limit is reached. */
  open(cols: number, rows: number, opts: SpawnOptions = {}): PtyLike | null {
    if (this.live.size >= this.max) return null;
    const pty = this.spawn(cols, rows, opts);
    this.live.add(pty);
    pty.onExit(() => this.live.delete(pty));
    return pty;
  }

  close(pty: PtyLike): void {
    if (!this.live.delete(pty)) return;
    // SIGHUP is what a terminal sends when it closes: the shell passes it on to its jobs.
    try {
      pty.kill("SIGHUP");
    } catch {
      // Already gone.
    }
  }

  closeAll(): void {
    for (const pty of [...this.live]) this.close(pty);
  }
}

export const TERMINAL_LIMITS = { MIN: 1, MAX_COLS: 500, MAX_ROWS: 200, MAX_INPUT: 64 * 1024 } as const;

export type ClientMessage = { type: "input"; data: string } | { type: "resize"; cols: number; rows: number };

const inRange = (n: unknown, max: number): n is number =>
  typeof n === "number" && Number.isInteger(n) && n >= TERMINAL_LIMITS.MIN && n <= max;

/**
 * Browser → server frames are JSON envelopes, so a resize can never be confused with
 * something typed. Server → browser frames are raw shell output. Anything else is dropped.
 */
export function parseClientMessage(raw: unknown): ClientMessage | null {
  if (typeof raw !== "string" || raw.length > TERMINAL_LIMITS.MAX_INPUT + 64) return null;
  let msg: unknown;
  try {
    msg = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!msg || typeof msg !== "object") return null;
  const m = msg as Record<string, unknown>;
  if (m.type === "input" && typeof m.data === "string" && m.data.length <= TERMINAL_LIMITS.MAX_INPUT) {
    return { type: "input", data: m.data };
  }
  if (m.type === "resize" && inRange(m.cols, TERMINAL_LIMITS.MAX_COLS) && inRange(m.rows, TERMINAL_LIMITS.MAX_ROWS)) {
    return { type: "resize", cols: m.cols, rows: m.rows };
  }
  return null;
}

/** Initial size from the upgrade URL (?cols=&rows=), falling back to 80×24. */
export function initialSize(cols: string | undefined, rows: string | undefined): { cols: number; rows: number } {
  const c = Number(cols);
  const r = Number(rows);
  return {
    cols: inRange(c, TERMINAL_LIMITS.MAX_COLS) ? c : 80,
    rows: inRange(r, TERMINAL_LIMITS.MAX_ROWS) ? r : 24,
  };
}

/**
 * The shell's environment: yours, minus what only makes sense for the Hive server itself.
 * Started from `pnpm dev`, the server carries npm_* variables and node_modules/.bin on PATH;
 * started from a Claude Code session, it carries CLAUDECODE, which would make `claude` typed
 * in the terminal believe it is nested.
 */
export function shellEnv(env: NodeJS.ProcessEnv): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [key, value] of Object.entries(env)) {
    if (value === undefined) continue;
    if (/^(npm_|pnpm_)/i.test(key) || key === "CLAUDECODE" || key.startsWith("CLAUDE_CODE_")) continue;
    // A Hive server started inside tmux must not make its own tmux think it is nested.
    if (key === "TMUX" || key === "TMUX_PANE") continue;
    out[key] = value;
  }
  if (out.PATH) out.PATH = out.PATH.split(":").filter((p) => !p.includes("/node_modules/.bin")).join(":");
  out.TERM = "xterm-256color";
  out.COLORTERM = "truecolor";
  out.HIVE_TERMINAL = "1";
  return out;
}
