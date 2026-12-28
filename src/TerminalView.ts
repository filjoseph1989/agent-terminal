import { openUrl } from "@tauri-apps/plugin-opener";
import { FitAddon } from "@xterm/addon-fit";
import { WebLinksAddon } from "@xterm/addon-web-links";
import { WebglAddon } from "@xterm/addon-webgl";
import { Terminal, type ITheme } from "@xterm/xterm";
import "@xterm/xterm/css/xterm.css";

import { fontSize, onFontSize } from "./fontSize";
import {
  onPtyExit,
  ptyKill,
  ptyResize,
  ptySpawn,
  ptyWrite,
  type PtyExit,
  type PtyId,
} from "./ipc";

/** Scrollbar width in px, matching the app's other scrollbars (styles.css). */
const SCROLLBAR_WIDTH = 6;

const theme: ITheme = {
  background: "#0e1116",
  foreground: "#d6dae0",
  cursor: "#d6dae0",
  selectionBackground: "#3a4250",
  scrollbarSliderBackground: "#ffffff1f",
  scrollbarSliderHoverBackground: "#ffffff38",
  scrollbarSliderActiveBackground: "#ffffff4d",
  // The ruler sits behind the scrollbar; blend its edge into the background.
  overviewRulerBorder: "#0e1116",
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
  /** The PTY running the process. */
  readonly id: PtyId;
  /** Sends text to the process as if typed. */
  send: (data: string) => void;
  /** Stops the process. */
  kill: () => void;
  /** Stops listening and removes the terminal from the page. */
  dispose: () => void;
}

export interface TerminalOptions {
  /** Starts the process; defaults to the user's login shell. */
  spawn?: typeof ptySpawn;
  /** Called before the process starts, so handlers see its very first output. */
  beforeSpawn?: (term: Terminal) => void;
  /** Called with every chunk of output, after it's written to the terminal. */
  onOutput?: () => void;
  onExit?: (code: number | null) => void;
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

/** Opens a terminal in `container`, connected to a new process. */
export async function createTerminal(
  container: HTMLElement,
  options: TerminalOptions = {},
): Promise<TerminalSession> {
  const { spawn = ptySpawn, beforeSpawn, onOutput, onExit } = options;
  const term = new Terminal({
    fontFamily: '"JetBrains Mono", Menlo, monospace',
    fontSize: fontSize(),
    cursorBlink: true,
    macOptionIsMeta: true,
    scrollback: 10_000,
    // Decorations (the `ls` icons) are still a proposed xterm API.
    allowProposedApi: true,
    // xterm sizes its scrollbar from the overview ruler: a thin modern bar.
    overviewRuler: { width: SCROLLBAR_WIDTH },
    theme,
  });
  const fit = new FitAddon();
  term.loadAddon(fit);
  // ⌘-click opens a link, like iTerm and VS Code; a plain click stays a selection click.
  term.loadAddon(
    new WebLinksAddon((event, uri) => {
      if (event.metaKey) openUrl(uri).catch(logError);
    }),
  );
  term.open(container);
  loadWebgl(term);
  fit.fit();
  beforeSpawn?.(term);

  const session: { id?: PtyId; exited: boolean } = { exited: false };
  // Exits that arrive before `spawn` returns, so a process that dies at once is still reported.
  const earlyExits = new Map<PtyId, PtyExit>();

  const handleExit = (exit: PtyExit): void => {
    session.exited = true;
    const status = exit.code === null ? "" : ` with code ${exit.code}`;
    term.write(`\r\n\x1b[2m[process exited${status}]\x1b[0m\r\n`);
    onExit?.(exit.code);
  };

  const unlisten = await onPtyExit((exit) => {
    if (session.id === undefined) earlyExits.set(exit.id, exit);
    else if (exit.id === session.id) handleExit(exit);
  });

  const id = await spawn(term.cols, term.rows, (data) => {
    term.write(data);
    onOutput?.();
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
  const observer = new ResizeObserver(() => {
    // Skip while hidden: fitting a zero-size element breaks the layout.
    if (container.offsetWidth > 0) fit.fit();
  });
  observer.observe(container);
  const stopFontSize = onFontSize((size) => {
    term.options.fontSize = size;
    if (container.offsetWidth > 0) fit.fit();
  });

  return {
    term,
    id,
    send,
    kill: () => {
      if (!session.exited) ptyKill(id).catch(logError);
    },
    dispose: () => {
      unlisten();
      stopFontSize();
      observer.disconnect();
      term.dispose();
    },
  };
}
