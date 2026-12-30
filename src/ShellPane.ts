// One split pane: a shell in a terminal, plus what the app tracks about it (folder,
// commands, whether it's at its prompt). The prompt line, editor and Claude pane are
// shared; the app points them at the active pane.
import type { Terminal } from "@xterm/xterm";

import { FileList } from "./fileList";
import { ptySpawn } from "./ipc";
import { attachShellIntegration } from "./shellIntegration";
import { createTerminal, type TerminalSession } from "./TerminalView";

/** How long the terminal must be quiet before the app draws into it. */
const QUIET_MS = 40;

export interface ShellPaneEvents {
  /** The shell drew its prompt. */
  promptStart: (pane: ShellPane) => void;
  /** A command started. */
  commandStart: (pane: ShellPane) => void;
  commandDone: (pane: ShellPane, code: number | null) => void;
  /** The shell's folder changed; `pane.cwd` already holds the new one. */
  cwdChanged: (pane: ShellPane) => void;
  exit: (pane: ShellPane) => void;
  /** Something in the pane got focus (a click, or the app focusing its terminal). */
  focus: (pane: ShellPane) => void;
  /** A key for the terminal; return false to keep it from the shell. */
  key: (pane: ShellPane, event: KeyboardEvent) => boolean;
  contextMenu: (pane: ShellPane, event: MouseEvent) => void;
}

export class ShellPane {
  readonly element: HTMLElement;
  cwd: string;
  /** Commands on the shell's PATH, for routing. */
  commands = new Set<string>();
  /** At its prompt: the prompt line types here (when this pane is active). */
  idle = false;
  /**
   * List the folder at the next prompt: set by a folder click or a plain `cd` (cleared
   * if it fails), and by a pane opened on a folder.
   */
  listAfterCd = false;
  /** The last command's exit code, for the prompt line. */
  exitCode: number | null = null;
  private lastOutputAt = 0;
  private session!: TerminalSession;
  private list!: FileList;

  private constructor(cwd: string) {
    this.cwd = cwd;
    this.element = document.createElement("div");
    this.element.className = "terminal-pane";
  }

  /**
   * Starts a shell in `cwd` inside a new pane. `place` puts the pane on the page before
   * the terminal opens, so it starts at its real size. `greeting` is written first;
   * with `list`, the folder is listed once the first prompt shows.
   */
  static async create(
    cwd: string,
    events: ShellPaneEvents,
    place: (element: HTMLElement) => void,
    { greeting, list = false }: { greeting?: string; list?: boolean } = {},
  ): Promise<ShellPane> {
    const pane = new ShellPane(cwd);
    pane.listAfterCd = list;
    place(pane.element);
    pane.element.addEventListener("focusin", () => {
      events.focus(pane);
    });
    pane.element.addEventListener(
      "contextmenu",
      (event) => {
        events.contextMenu(pane, event);
      },
      { capture: true },
    );
    pane.session = await createTerminal(pane.element, {
      spawn: (cols, rows, onData) => ptySpawn(cols, rows, onData, cwd),
      beforeSpawn: (term) => {
        if (greeting) term.write(greeting);
        attachShellIntegration(term, {
          promptStart: () => {
            events.promptStart(pane);
          },
          commandStart: () => {
            events.commandStart(pane);
          },
          commandDone: (code) => {
            pane.exitCode = code;
            events.commandDone(pane, code);
          },
          cwd: (path) => {
            // Reported after every command; only a real change counts.
            if (path === pane.cwd) return;
            pane.cwd = path;
            events.cwdChanged(pane);
          },
          commands: (names) => {
            pane.commands = new Set(names);
          },
        });
      },
      onOutput: () => {
        pane.lastOutputAt = performance.now();
      },
      onExit: () => {
        pane.idle = false;
        events.exit(pane);
      },
    });
    pane.list = new FileList(pane.term);
    pane.term.attachCustomKeyEventHandler((event) => events.key(pane, event));
    return pane;
  }

  get term(): Terminal {
    return this.session.term;
  }

  /** `ls` and `diff` lists in this pane's terminal. */
  get fileList(): FileList {
    return this.list;
  }

  /** Sends text to the shell as if typed. */
  send(text: string): void {
    this.session.send(text);
  }

  /** Marks the pane at its prompt (keys go to the prompt line) or not (keys go to the shell). */
  setIdle(value: boolean): void {
    this.idle = value;
    this.term.options.disableStdin = value;
  }

  /** Runs `action` once the terminal has had no output for a moment (max 1 s). */
  whenQuiet(action: () => void): void {
    const started = performance.now();
    const check = (): void => {
      const now = performance.now();
      if (now - this.lastOutputAt >= QUIET_MS || now - started >= 1000)
        action();
      else setTimeout(check, QUIET_MS);
    };
    setTimeout(check, QUIET_MS);
  }

  /** Stops the shell and removes the terminal. */
  dispose(): void {
    this.list.dispose();
    this.session.kill();
    this.session.dispose();
    this.element.remove();
  }
}
