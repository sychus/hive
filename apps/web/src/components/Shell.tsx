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

/**
 * A real login shell on this machine, over a WebSocket to the local server. The shell lives
 * as long as this component: unmounting (or "New shell") hangs it up.
 */
export function Shell({ visible }: { visible: boolean }) {
  const host = useRef<HTMLDivElement>(null);
  const term = useRef<Terminal | null>(null);
  const [state, setState] = useState<State>(STATE.CONNECTING);
  const [closed, setClosed] = useState<string | null>(null);
  const [generation, setGeneration] = useState(0);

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
    });
    const fit = new FitAddon();
    terminal.loadAddon(fit);
    terminal.open(el);
    fit.fit();
    term.current = terminal;

    const scheme = window.location.protocol === "https:" ? "wss" : "ws";
    const socket = new WebSocket(`${scheme}://${window.location.host}/api/terminal?cols=${terminal.cols}&rows=${terminal.rows}`);
    const send = (msg: object) => {
      if (socket.readyState === WebSocket.OPEN) socket.send(JSON.stringify(msg));
    };

    socket.onopen = () => {
      setState(STATE.OPEN);
      send({ type: "resize", cols: terminal.cols, rows: terminal.rows });
      terminal.focus();
    };
    socket.onmessage = (e) => {
      if (typeof e.data === "string") terminal.write(e.data);
    };
    socket.onclose = (e) => {
      setState(STATE.CLOSED);
      setClosed(closedText(e.code, e.reason));
    };

    const input = terminal.onData((data) => send({ type: "input", data }));
    const resize = terminal.onResize(({ cols, rows }) => send({ type: "resize", cols, rows }));
    // Hidden views have no size: fit() would propose nothing, so only fit what is on screen.
    const observer = new ResizeObserver(() => {
      if (el.clientWidth > 0 && el.clientHeight > 0) fit.fit();
    });
    observer.observe(el);

    return () => {
      observer.disconnect();
      input.dispose();
      resize.dispose();
      socket.onclose = null;
      socket.close();
      terminal.dispose();
      term.current = null;
    };
  }, [generation]);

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
        <button
          type="button"
          onClick={() => setGeneration((g) => g + 1)}
          className="ml-auto inline-flex min-h-8 items-center rounded-lg border border-white/10 px-3 text-[12px] font-medium text-zinc-300 hover:bg-white/5 hover:text-zinc-100"
        >
          New shell
        </button>
      </div>
      {closed ? (
        <div role="status" className="border-b border-line bg-white/3 px-4 py-2 text-[12px] text-zinc-400">
          {closed} Use “New shell” to start another.
        </div>
      ) : null}
      <div ref={host} className="min-h-0 min-w-0 flex-1 overflow-hidden px-3 py-2" />
    </section>
  );
}
