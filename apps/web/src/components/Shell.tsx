import { FitAddon } from "@xterm/addon-fit";
import { Terminal } from "@xterm/xterm";
import "@xterm/xterm/css/xterm.css";
import { useEffect, useRef, useState } from "react";
import { cn } from "../lib/cn";

const STATE = { CONNECTING: "connecting", OPEN: "open", CLOSED: "closed" } as const;
type State = (typeof STATE)[keyof typeof STATE];

/** Close codes from the server (apps/server/src/terminal/route.ts). */
function closedText(code: number, reason: string): string {
  if (code === 4001) return "Too many terminals are open. Close one and start a new shell.";
  if (code === 4002) return "The shell couldn't start. Check the Hive server's log.";
  if (reason.startsWith("exit:")) return `The shell exited (code ${reason.slice(5)}).`;
  return "The connection to the Hive server closed.";
}

const THEME = {
  background: "#09090b",
  foreground: "#e4e4e7",
  cursor: "#a78bfa",
  cursorAccent: "#09090b",
  selectionBackground: "#7c3aed55",
  black: "#18181b",
  brightBlack: "#52525b",
  red: "#f87171",
  brightRed: "#fca5a5",
  green: "#34d399",
  brightGreen: "#6ee7b7",
  yellow: "#fbbf24",
  brightYellow: "#fcd34d",
  blue: "#60a5fa",
  brightBlue: "#93c5fd",
  magenta: "#a78bfa",
  brightMagenta: "#c4b5fd",
  cyan: "#38bdf8",
  brightCyan: "#7dd3fc",
  white: "#d4d4d8",
  brightWhite: "#fafafa",
};

/** Reconnect attempts after the server went away (a restart takes a second or two). */
const RECONNECT_MS = 1000;
const RECONNECT_FOR_MS = 60_000;

/**
 * OSC 52 ("set clipboard"), as tmux sends it when you select text with the mouse: `c;<base64>`.
 * Only writes are honored; a query ("?") would let a program read your clipboard, so it is ignored.
 */
export function clipboardText(data: string): string | null {
  const i = data.indexOf(";");
  if (i < 0) return null;
  const payload = data.slice(i + 1);
  if (!payload || payload === "?") return null;
  try {
    const bytes = Uint8Array.from(atob(payload), (ch) => ch.charCodeAt(0));
    return new TextDecoder().decode(bytes);
  } catch {
    return null;
  }
}

/**
 * The terminal, over a WebSocket to the local server.
 * - persistent (tmux): the shell lives in Hive's tmux session. Leaving the page or a server
 *   restart only detaches; the view reconnects by itself and tmux redraws everything.
 * - not persistent: a login shell that lives as long as this component.
 */
export function Shell({ visible, persistent, tab }: { visible: boolean; persistent: boolean; tab: string }) {
  const host = useRef<HTMLDivElement>(null);
  const term = useRef<Terminal | null>(null);
  const [state, setState] = useState<State>(STATE.CONNECTING);
  const [closed, setClosed] = useState<string | null>(null);
  // Each value is one fresh mount; `fresh` asks the server to end what ran there first.
  const [generation, setGeneration] = useState({ n: 0, fresh: false });
  const [confirming, setConfirming] = useState(false);

  useEffect(() => {
    const el = host.current;
    if (!el) return;
    setState(STATE.CONNECTING);
    setClosed(null);

    const terminal = new Terminal({
      theme: THEME,
      // Prompts like Powerlevel10k and Starship draw icons from a Nerd Font: fall back to one per glyph.
      fontFamily: '"Geist Mono Variable", "Hack Nerd Font Mono", "MesloLGS NF", "JetBrainsMono Nerd Font Mono", "Symbols Nerd Font Mono", ui-monospace, monospace',
      fontSize: 13,
      lineHeight: 1.2,
      cursorBlink: true,
      scrollback: 5000,
      allowProposedApi: false,
      // tmux owns the mouse; Option+drag still makes a plain browser selection (copy with Cmd+C).
      macOptionClickForcesSelection: true,
    });
    const fit = new FitAddon();
    terminal.loadAddon(fit);
    terminal.open(el);
    fit.fit();
    term.current = terminal;

    const osc52 = terminal.parser.registerOscHandler(52, (data) => {
      const text = clipboardText(data);
      if (text) void navigator.clipboard?.writeText(text).catch(() => {});
      return true;
    });

    let socket: WebSocket | null = null;
    let disposed = false;
    let retryTimer: ReturnType<typeof setTimeout> | null = null;
    let downSince: number | null = null;
    const send = (msg: object) => {
      if (socket?.readyState === WebSocket.OPEN) socket.send(JSON.stringify(msg));
    };

    const connect = (fresh: boolean) => {
      const scheme = window.location.protocol === "https:" ? "wss" : "ws";
      const ws = new WebSocket(
        `${scheme}://${window.location.host}/api/terminal?cols=${terminal.cols}&rows=${terminal.rows}&tab=${encodeURIComponent(tab)}${fresh ? "&fresh=1" : ""}`,
      );
      socket = ws;
      ws.onopen = () => {
        downSince = null;
        setState(STATE.OPEN);
        setClosed(null);
        // tmux redraws the whole screen on attach: start from a clean slate, never a stale copy.
        if (persistent) terminal.reset();
        send({ type: "resize", cols: terminal.cols, rows: terminal.rows });
        terminal.focus();
      };
      ws.onmessage = (e) => {
        if (typeof e.data === "string") terminal.write(e.data);
      };
      ws.onclose = (e) => {
        if (disposed) return;
        // The server went away (restart, crash): with tmux the shell is still there, so reattach.
        const serverGone = e.code === 1006 || e.code === 1001 || e.code === 1012;
        downSince ??= Date.now();
        if (persistent && serverGone && Date.now() - downSince < RECONNECT_FOR_MS) {
          setState(STATE.CONNECTING);
          retryTimer = setTimeout(() => connect(false), RECONNECT_MS);
          return;
        }
        setState(STATE.CLOSED);
        setClosed(closedText(e.code, e.reason));
      };
    };
    connect(generation.fresh);

    const input = terminal.onData((data) => send({ type: "input", data }));
    const resize = terminal.onResize(({ cols, rows }) => send({ type: "resize", cols, rows }));
    // Hidden views have no size: fit() would propose nothing, so only fit what is on screen.
    const observer = new ResizeObserver(() => {
      if (el.clientWidth > 0 && el.clientHeight > 0) fit.fit();
    });
    observer.observe(el);

    return () => {
      disposed = true;
      if (retryTimer) clearTimeout(retryTimer);
      observer.disconnect();
      input.dispose();
      resize.dispose();
      osc52.dispose();
      if (socket) {
        socket.onclose = null;
        socket.close();
      }
      terminal.dispose();
      term.current = null;
    };
  }, [generation, persistent, tab]);

  // "Restart shell" ends everything running in the tmux session: ask for a second click.
  useEffect(() => {
    if (!confirming) return;
    const t = setTimeout(() => setConfirming(false), 4000);
    return () => clearTimeout(t);
  }, [confirming]);

  const restart = () => {
    if (persistent && !confirming) return setConfirming(true);
    setConfirming(false);
    setGeneration((g) => ({ n: g.n + 1, fresh: persistent }));
  };

  useEffect(() => {
    if (visible && state === STATE.OPEN) term.current?.focus();
  }, [visible, state]);

  return (
    <section className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden rounded-2xl border border-line bg-zinc-950">
      <div className="flex items-center gap-3 border-b border-line px-4 py-2">
        <span
          className={cn(
            "size-2 rounded-full",
            state === STATE.OPEN ? "bg-done" : state === STATE.CONNECTING ? "animate-blink bg-working" : "bg-offline",
          )}
          aria-hidden="true"
        />
        <span className="text-[13px] font-medium text-zinc-200">Shell on this Mac</span>
        <span className="text-[12px] text-zinc-500">
          {state === STATE.OPEN ? "connected" : state === STATE.CONNECTING ? "connecting…" : "closed"}
        </span>
        {persistent ? (
          <span className="hidden text-[12px] text-zinc-500 md:inline" title="It runs in Hive's own tmux: tmux -L hive attach">
            · keeps running when you leave
          </span>
        ) : null}
        <button
          type="button"
          onClick={restart}
          className={cn(
            "ml-auto inline-flex min-h-8 items-center rounded-lg border px-3 text-[12px] font-medium",
            confirming
              ? "border-red-400/50 text-red-200 hover:bg-red-400/10"
              : "border-white/10 text-zinc-300 hover:bg-white/5 hover:text-zinc-100",
          )}
        >
          {confirming ? "Click again: ends what runs in it" : persistent ? "Restart shell" : "New shell"}
        </button>
      </div>
      {closed ? (
        <div role="status" className="border-b border-line bg-white/3 px-4 py-2 text-[12px] text-zinc-400">
          {closed} Use “{persistent ? "Restart shell" : "New shell"}” to start another.
        </div>
      ) : null}
      <div ref={host} className="min-h-0 min-w-0 flex-1 overflow-hidden px-3 py-2" />
    </section>
  );
}
