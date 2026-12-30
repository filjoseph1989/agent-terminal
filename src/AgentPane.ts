// The agent pane: the real `claude` CLI in its own terminal (PLAN.md §3.3).
// Started on first use, then kept running so the session remembers the conversation.
import { agentSpawn, type PtyId } from "./ipc";
import { createTerminal, type TerminalSession } from "./TerminalView";

/** Gap between the paste and Enter, so the TUI treats Enter as "submit". */
const SUBMIT_DELAY_MS = 50;
/** Exit status of a normal quit (`/exit`, Ctrl+D). */
const EXIT_OK = 0;
/** Exit status of a shell command that wasn't found. */
const COMMAND_NOT_FOUND = 127;

const BRACKETED_PASTE_START = "\x1b[200~";
const BRACKETED_PASTE_END = "\x1b[201~";
const ESCAPE = "\x1b";

/** Thrown when the user cancels starting Claude (the continue-or-new question). */
export class StartCancelled extends Error {
  constructor() {
    super("Starting Claude was cancelled");
    this.name = "StartCancelled";
  }
}

interface Running {
  session: TerminalSession;
  id: PtyId;
  /**
   * Resolves once `claude` is past its startup questions (trust, login): signalled by its
   * first hook event, since hooks only run in a trusted folder. Also resolves on exit.
   */
  ready: Promise<void>;
  isReady: boolean;
  markReady: () => void;
}

export class AgentPane {
  readonly element = document.createElement("section");
  private running: Running | null = null;
  private starting: Promise<Running> | null = null;
  /** Sessions ended on purpose (`restart`); their exit changes nothing. */
  private readonly stopped = new WeakSet<TerminalSession>();
  /** Set by `restart`: the next start is a new session, without asking. */
  private startNew = false;

  /**
   * `cwd` gives the folder to start `claude` in, and `chooseResume` decides whether to
   * continue the last session there (it may ask the user; `null` cancels the start, and
   * the call that started it rejects with {@link StartCancelled}). `onExit` runs when `claude`
   * ends (after a normal quit the pane has closed); the next `ask` starts it again.
   * `args` gives the extra flags for each start (from the settings file).
   */
  constructor(
    private readonly cwd: () => string,
    private readonly chooseResume: (cwd: string) => Promise<boolean | null>,
    private readonly onExit: () => void,
    private readonly args: () => readonly string[],
  ) {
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

  /** False while `claude` is starting, or still asking its startup questions. */
  get isReady(): boolean {
    return this.running?.isReady ?? false;
  }

  /** Called for each hook event from this pane's `claude`: it's running and trusted. */
  markReady(): void {
    this.running?.markReady();
  }

  show(): void {
    this.element.hidden = false;
  }

  hide(): void {
    this.element.hidden = true;
  }

  /**
   * Shows the pane, starting `claude` if needed, and gives it the keys. While the
   * continue-or-new question waits, the pane stays hidden: it would only be empty.
   */
  async open(): Promise<void> {
    await this.ensureRunning();
    this.show();
    this.focus();
  }

  async toggle(): Promise<void> {
    if (this.isVisible) this.hide();
    else await this.open();
  }

  focus(): void {
    this.running?.session.term.focus();
  }

  /**
   * Types `text` into Claude's prompt and submits it. While `claude` is still starting,
   * the pane gets the keys (for questions like "Trust this folder?") and `text` waits:
   * sending it early would answer the question with Enter.
   */
  async ask(text: string): Promise<void> {
    const running = await this.ensureRunning();
    this.show();
    if (!running.isReady) {
      this.focus();
      await running.ready;
      if (this.running !== running) throw new Error("Claude exited");
    }
    const { session } = running;
    session.send(`${BRACKETED_PASTE_START}${text}${BRACKETED_PASTE_END}`);
    await delay(SUBMIT_DELAY_MS);
    session.send("\r");
  }

  /** Stops the current turn (Claude's Esc), keeping the session. */
  interrupt(): void {
    this.running?.session.send(ESCAPE);
  }

  /** Ends the session and starts a new one. */
  async restart(): Promise<void> {
    this.stop();
    this.startNew = true;
    await this.open();
  }

  private stop(): void {
    const running = this.running;
    this.running = null;
    this.starting = null;
    if (running) {
      this.stopped.add(running.session);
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
    const cwd = this.cwd();
    const args = this.args();
    const resume = this.startNew ? false : await this.chooseResume(cwd);
    if (resume === null) {
      this.hide();
      throw new StartCancelled();
    }
    this.startNew = false;
    // Shown now, so Claude's own startup questions ("Trust this folder?") can be answered.
    this.show();
    this.element.replaceChildren();
    const host = document.createElement("div");
    host.className = "agent-terminal";
    this.element.append(host);

    let resolveReady = (): void => undefined;
    const ready = new Promise<void>((resolve) => {
      resolveReady = resolve;
    });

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
      if (this.stopped.has(session)) return;
      this.running = null;
      // A normal quit closes the pane; after a failure it stays open to show why.
      if (code === EXIT_OK) {
        session.dispose();
        this.element.replaceChildren();
        this.hide();
      }
      this.onExit();
    };

    const session = await createTerminal(host, {
      spawn: (cols, rows, onData) =>
        agentSpawn({ cwd, resume, args }, cols, rows, onData),
      onExit: (code) => {
        resolveReady();
        if (state.session) handleExit(state.session, code);
        else state.earlyExit = { code };
      },
    });
    state.session = session;

    const running: Running = {
      session,
      id: session.id,
      ready,
      isReady: false,
      markReady: () => {
        running.isReady = true;
        resolveReady();
      },
    };
    this.running = running;
    if (state.earlyExit) handleExit(session, state.earlyExit.code);
    return running;
  }
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
