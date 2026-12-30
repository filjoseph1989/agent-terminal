// The app-owned input line at the bottom of the window (PLAN.md §3.1).
import type { History } from "./history";
import { commonPrefix, escapeSpaces, lastToken, unescapeSpaces } from "./paths";
import type { Mode, RouteKind } from "./router";

export interface PromptLineOptions {
  history: History;
  /** Where the line would go if submitted now, for the live badge. */
  preview: (line: string, mode: Mode) => RouteKind | null;
  /** Path completions for an unescaped token. */
  complete: (token: string) => Promise<string[]>;
  onSubmit: (line: string, mode: Mode) => void;
  /** Escape with nothing else to dismiss, e.g. to close the editor panel. */
  onEscape: () => void;
  /** Ctrl+C on an empty line, e.g. to interrupt Claude. */
  onInterrupt: () => void;
  /** True for the key that cycles the mode (Ctrl+Space unless rebound). */
  isModeKey: (event: KeyboardEvent) => boolean;
}

export type AgentStatus = "off" | "idle" | "working" | "waiting";

/** One answer to {@link PromptLine.choose}: its button text and the key that picks it. */
export interface Choice {
  label: string;
  /** A `KeyboardEvent.key`, e.g. `Enter` or `n` (letters match either case). */
  key: string;
  /** How the key is shown on the button, e.g. `⏎` or `N`. */
  keyLabel: string;
}

interface PendingChoice {
  choices: readonly Choice[];
  cancellable: boolean;
  resolve: (index: number) => void;
}

/** What {@link PromptLine.choose} resolves to when cancelled (Esc or the Cancel button). */
export const CANCELLED = -1;

const AGENT_LABELS: Readonly<Record<AgentStatus, string>> = {
  off: "",
  idle: "",
  working: "● Claude working…",
  waiting: "● Claude needs you",
};

const NEXT_MODE: Readonly<Record<Mode, Mode>> = {
  auto: "shell",
  shell: "agent",
  agent: "auto",
};
const MAX_HINTS = 30;

function element<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className: string,
): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  el.className = className;
  return el;
}

export class PromptLine {
  readonly element = element("div", "prompt");
  private readonly notice = element("div", "prompt-notice");
  private readonly hints = element("div", "prompt-hints");
  private readonly choiceBar = element("div", "prompt-choice");
  private pendingChoice: PendingChoice | null = null;
  private readonly status = element("span", "prompt-status");
  private readonly badge = element("span", "prompt-badge");
  private readonly agent = element("span", "prompt-agent");
  private readonly input = element("input", "prompt-input");
  private mode: Mode = "auto";

  constructor(private readonly options: PromptLineOptions) {
    const row = element("div", "prompt-row");
    const caret = element("span", "prompt-caret");
    caret.textContent = "›";
    // The folder isn't repeated here: the title bar shows it.
    row.append(this.status, this.agent, this.badge, caret, this.input);
    this.choiceBar.hidden = true;
    this.element.append(this.notice, this.hints, this.choiceBar, row);

    Object.assign(this.input, {
      type: "text",
      spellcheck: false,
      autocomplete: "off",
      ariaLabel: "Command or request",
    });
    this.input.setAttribute("autocapitalize", "off");
    this.input.addEventListener("keydown", (event) => {
      this.onKeyDown(event);
    });
    this.input.addEventListener("input", () => {
      this.clearHints();
      this.updateBadge();
    });
    this.element.addEventListener("mousedown", (event) => {
      if (event.target !== this.input) event.preventDefault();
      this.focus();
    });
    this.updateBadge();
  }

  get currentMode(): Mode {
    return this.mode;
  }

  setMode(mode: Mode): void {
    this.mode = mode;
    this.updateBadge();
  }

  /** Shows a red marker for a failed command; hides it for 0 or unknown. */
  setExitCode(code: number | null): void {
    this.status.textContent = code ? `✗ ${code}` : "";
  }

  setAgentStatus(status: AgentStatus): void {
    this.agent.textContent = AGENT_LABELS[status];
    this.agent.dataset.state = status;
  }

  notify(message: string, tone: "info" | "error" = "info"): void {
    this.notice.textContent = message;
    this.notice.dataset.tone = tone;
  }

  show(): void {
    this.element.hidden = false;
  }

  hide(): void {
    this.element.hidden = true;
  }

  focus(): void {
    this.input.focus();
  }

  /** Types `text` at the cursor, e.g. a key pressed while the terminal had focus. */
  insert(text: string): void {
    if (this.pendingChoice) return;
    this.input.setRangeText(
      text,
      this.input.selectionStart ?? 0,
      this.input.selectionEnd ?? 0,
      "end",
    );
    this.updateBadge();
  }

  /**
   * Asks `question` above the input; resolves to the index of the answer picked by
   * click or key. Other keys are held back until then. With `cancellable`, a Cancel
   * button and Esc resolve to {@link CANCELLED}.
   */
  choose(
    question: string,
    choices: readonly Choice[],
    { cancellable = false }: { cancellable?: boolean } = {},
  ): Promise<number> {
    this.pendingChoice?.resolve(0);
    const text = element("span", "prompt-choice-question");
    text.textContent = question;
    const buttons = choices.map((choice, index) => {
      const button = element("button", "prompt-choice-button");
      button.type = "button";
      const key = element("kbd", "prompt-choice-key");
      key.textContent = choice.keyLabel;
      button.append(choice.label, key);
      button.addEventListener("click", () => {
        this.pick(index);
      });
      return button;
    });
    if (cancellable) {
      const cancel = element("button", "prompt-choice-button cancel");
      cancel.type = "button";
      const key = element("kbd", "prompt-choice-key");
      key.textContent = "Esc";
      cancel.append("Cancel", key);
      cancel.addEventListener("click", () => {
        this.pick(CANCELLED);
      });
      buttons.push(cancel);
    }
    this.choiceBar.replaceChildren(text, ...buttons);
    this.choiceBar.hidden = false;
    this.focus();
    return new Promise((resolve) => {
      this.pendingChoice = { choices, cancellable, resolve };
    });
  }

  private pick(index: number): void {
    const pending = this.pendingChoice;
    if (!pending) return;
    this.pendingChoice = null;
    this.choiceBar.hidden = true;
    this.choiceBar.replaceChildren();
    pending.resolve(index);
  }

  private onKeyDown(event: KeyboardEvent): void {
    if (this.pendingChoice) {
      const key = event.key.toLowerCase();
      const index = this.pendingChoice.choices.findIndex(
        (choice) => choice.key.toLowerCase() === key,
      );
      if (index >= 0) this.pick(index);
      else if (event.key === "Escape" && this.pendingChoice.cancellable)
        this.pick(CANCELLED);
      event.preventDefault();
      return;
    }
    const { key, ctrlKey } = event;
    if (key === "Enter") this.submit();
    else if (key === "ArrowUp")
      this.replaceLine(this.options.history.previous(this.input.value));
    else if (key === "ArrowDown") this.replaceLine(this.options.history.next());
    else if (key === "Tab") void this.completeToken();
    else if (ctrlKey && key === "c") {
      if (this.input.value) this.clearLine();
      else this.options.onInterrupt();
    } else if (this.options.isModeKey(event))
      this.setMode(NEXT_MODE[this.mode]);
    else if (key === "Escape") this.escape();
    else return;
    event.preventDefault();
  }

  private submit(): void {
    const line = this.input.value;
    this.options.history.add(line);
    this.input.value = "";
    this.notify("");
    this.clearHints();
    this.updateBadge();
    this.options.onSubmit(line, this.mode);
  }

  private clearLine(): void {
    this.input.value = "";
    this.options.history.reset();
    this.clearHints();
    this.updateBadge();
  }

  /** Puts `text` back in the input, e.g. a message that wasn't sent after all. */
  restore(text: string): void {
    this.replaceLine(text);
    this.focus();
  }

  private replaceLine(text: string | undefined): void {
    if (text === undefined) return;
    this.input.value = text;
    this.input.setSelectionRange(text.length, text.length);
    this.updateBadge();
  }

  private async completeToken(): Promise<void> {
    const line = this.input.value.slice(
      0,
      this.input.selectionStart ?? this.input.value.length,
    );
    const { start, token } = lastToken(line);
    const candidates = await this.options.complete(unescapeSpaces(token));
    if (candidates.length === 0) return;

    const only = candidates.length === 1 ? candidates[0] : undefined;
    const replacement = escapeSpaces(only ?? commonPrefix(candidates));
    const suffix = only && !only.endsWith("/") ? " " : "";
    this.input.setRangeText(replacement + suffix, start, line.length, "end");
    this.updateBadge();

    if (only) this.clearHints();
    else this.showHints(candidates);
  }

  private showHints(candidates: readonly string[]): void {
    const names = candidates.map((c) =>
      c.slice(c.lastIndexOf("/", c.length - 2) + 1),
    );
    const more =
      names.length > MAX_HINTS ? `  … ${names.length - MAX_HINTS} more` : "";
    this.hints.textContent = names.slice(0, MAX_HINTS).join("  ") + more;
  }

  private escape(): void {
    if (this.hints.hasChildNodes()) this.clearHints();
    else this.options.onEscape();
  }

  private clearHints(): void {
    this.hints.replaceChildren();
  }

  private updateBadge(): void {
    const kind = this.options.preview(this.input.value, this.mode);
    const target = this.mode === "auto" ? kind : this.mode;
    this.badge.textContent =
      this.mode === "auto" && kind ? `auto · ${kind}` : this.mode;
    this.badge.dataset.kind = target ?? "none";
  }
}
