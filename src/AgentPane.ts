// The agent pane: the real `claude` CLI in its own terminal (PLAN.md §3.3).
// Started on first use, then kept running so the session remembers the conversation.
import { agentSpawn, type PtyId } from "./ipc";
import { createTerminal, type TerminalSession } from "./TerminalView";

/** `claude` is ready for input once its first screen has been quiet this long. */
const READY_QUIET_MS = 500;
/** Send anyway after this long, in case it never goes quiet. */
const READY_TIMEOUT_MS = 15_000;
/** Gap between the paste and Enter, so the TUI treats Enter as "submit". */
const SUBMIT_DELAY_MS = 50;
/** Exit status of a shell command that wasn't found. */
const COMMAND_NOT_FOUND = 127;

const BRACKETED_PASTE_START = "\x1b[200~";
const BRACKETED_PASTE_END = "\x1b[201~";
const ESCAPE = "\x1b";

interface Running {
  session: TerminalSession;
  id: PtyId;
  ready: Promise<void>;
}

export class AgentPane {
  readonly element = document.createElement("section");
  private running: Running | null = null;
  private starting: Promise<Running> | null = null;

  /** `onExit` runs when `claude` ends; the next `ask` starts a fresh session. */
  constructor(private readonly onExit: () => void) {
    this.element.className = "agent-pane";
    this.element.hidden = true;
  }

  get isVisible(): boolean {
    return !this.element.hidden;
  }

  /** The PTY running `claude`, to match hook events to this pane. */
  get ptyId(): PtyId | null {
    return this.running?.id ?? null;
  }

  show(): void {
    this.element.hidden = false;
  }

  hide(): void {
    this.element.hidden = true;
  }

  /** Shows the pane, starting `claude` if needed. */
  async open(): Promise<void> {
    this.show();
    await this.ensureRunning();
  }

  async toggle(): Promise<void> {
    if (this.isVisible) this.hide();
    else await this.open();
  }

  focus(): void {
    this.running?.session.term.focus();
  }

  /** Types `text` into Claude's prompt and submits it. */
  async ask(text: string): Promise<void> {
    this.show();
    const { session, ready } = await this.ensureRunning();
    await ready;
    session.send(`${BRACKETED_PASTE_START}${text}${BRACKETED_PASTE_END}`);
    await delay(SUBMIT_DELAY_MS);
    session.send("\r");
  }

  /** Stops the current turn (Claude's Esc), keeping the session. */
  interrupt(): void {
    this.running?.session.send(ESCAPE);
  }

  /** Ends the session and starts a fresh one. */
  async restart(): Promise<void> {
    this.stop();
    await this.open();
  }

  private stop(): void {
    const running = this.running;
    this.running = null;
    this.starting = null;
    if (running) {
      running.session.kill();
      running.session.dispose();
    }
    this.element.replaceChildren();
  }

  private ensureRunning(): Promise<Running> {
    if (this.running) return Promise.resolve(this.running);
    this.starting ??= this.start().finally(() => {
      this.starting = null;
    });
    return this.starting;
  }

  private async start(): Promise<Running> {
    this.element.replaceChildren();
    const host = document.createElement("div");
    host.className = "agent-terminal";
    this.element.append(host);

    let markReady = (): void => undefined;
    const ready = new Promise<void>((resolve) => {
      markReady = resolve;
    });
    let quietTimer: ReturnType<typeof setTimeout> | undefined;
    const timeout = setTimeout(markReady, READY_TIMEOUT_MS);

    // `claude` can exit before `createTerminal` returns (e.g. not installed), so the exit
    // is recorded and handled once the session exists.
    const state: {
      session?: TerminalSession;
      earlyExit?: { code: number | null };
    } = {};
    const handleExit = (
      session: TerminalSession,
      code: number | null,
    ): void => {
      if (code === COMMAND_NOT_FOUND) {
        session.term.write(
          "\r\n`claude` was not found. Install Claude Code, run `claude` once in a terminal" +
            " to sign in with your company account, then try again.\r\n",
        );
      }
      if (this.running?.session === session) this.running = null;
      this.onExit();
    };

    const session = await createTerminal(host, {
      spawn: agentSpawn,
      onOutput: () => {
        clearTimeout(quietTimer);
        quietTimer = setTimeout(() => {
          clearTimeout(timeout);
          markReady();
        }, READY_QUIET_MS);
      },
      onExit: (code) => {
        clearTimeout(timeout);
        markReady();
        if (state.session) handleExit(state.session, code);
        else state.earlyExit = { code };
      },
    });
    state.session = session;

    const running: Running = { session, id: session.id, ready };
    this.running = running;
    if (state.earlyExit) handleExit(session, state.earlyExit.code);
    return running;
  }
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
