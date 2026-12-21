import { FitAddon } from "@xterm/addon-fit";
import { WebglAddon } from "@xterm/addon-webgl";
import { Terminal, type ITheme } from "@xterm/xterm";
import "@xterm/xterm/css/xterm.css";

import {
  onPtyExit,
  ptyResize,
  ptySpawn,
  ptyWrite,
  type PtyExit,
  type PtyId,
} from "./ipc";

const theme: ITheme = {
  background: "#0e1116",
  foreground: "#d6dae0",
  cursor: "#d6dae0",
  selectionBackground: "#3a4250",
  black: "#1c2128",
  red: "#f47067",
  green: "#8ddb8c",
  yellow: "#e0b85a",
  blue: "#6cb6ff",
  magenta: "#dcbdfb",
  cyan: "#76e3ea",
  white: "#adbac7",
  brightBlack: "#636e7b",
  brightRed: "#ff938a",
  brightGreen: "#b4f1b4",
  brightYellow: "#f2cc60",
  brightBlue: "#96d0ff",
  brightMagenta: "#eedcff",
  brightCyan: "#b3f0ff",
  brightWhite: "#cdd9e5",
};

export interface TerminalSession {
  readonly term: Terminal;
  /** Sends text to the shell as if typed. */
  send: (data: string) => void;
}

export interface TerminalHooks {
  /** Called before the shell starts, so handlers see its very first output. */
  beforeSpawn: (term: Terminal) => void;
  onExit: () => void;
}

/** GPU rendering is much faster; xterm falls back to its DOM renderer if WebGL is unavailable. */
function loadWebgl(term: Terminal): void {
  try {
    const webgl = new WebglAddon();
    webgl.onContextLoss(() => {
      webgl.dispose();
    });
    term.loadAddon(webgl);
  } catch (err) {
    console.warn("WebGL renderer unavailable, using the DOM renderer", err);
  }
}

function logError(err: unknown): void {
  console.error(err);
}

/** Opens a terminal in `container`, connected to a new login shell. */
export async function createTerminal(
  container: HTMLElement,
  hooks: TerminalHooks,
): Promise<TerminalSession> {
  const term = new Terminal({
    fontFamily: '"JetBrains Mono", Menlo, monospace',
    fontSize: 13,
    cursorBlink: true,
    macOptionIsMeta: true,
    scrollback: 10_000,
    theme,
  });
  const fit = new FitAddon();
  term.loadAddon(fit);
  term.open(container);
  loadWebgl(term);
  fit.fit();
  hooks.beforeSpawn(term);

  const session: { id?: PtyId; exited: boolean } = { exited: false };
  // Exits that arrive before `ptySpawn` returns, so a shell that dies at once is still reported.
  const earlyExits = new Map<PtyId, PtyExit>();

  const handleExit = (exit: PtyExit): void => {
    session.exited = true;
    const status = exit.code === null ? "" : ` with code ${exit.code}`;
    term.write(`\r\n\x1b[2m[process exited${status}]\x1b[0m\r\n`);
    hooks.onExit();
  };

  await onPtyExit((exit) => {
    if (session.id === undefined) earlyExits.set(exit.id, exit);
    else if (exit.id === session.id) handleExit(exit);
  });

  const id = await ptySpawn(term.cols, term.rows, (data) => {
    term.write(data);
  });
  session.id = id;
  const early = earlyExits.get(id);
  if (early) handleExit(early);

  const send = (data: string): void => {
    if (!session.exited) ptyWrite(id, data).catch(logError);
  };
  term.onData(send);
  term.onResize(({ cols, rows }) => {
    if (!session.exited) ptyResize(id, cols, rows).catch(logError);
  });
  new ResizeObserver(() => {
    fit.fit();
  }).observe(container);

  return { term, send };
}
