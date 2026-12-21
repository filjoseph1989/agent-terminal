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
}

export type AgentStatus = "off" | "idle" | "working" | "waiting";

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
  private readonly cwd = element("span", "prompt-cwd");
  private readonly status = element("span", "prompt-status");
  private readonly badge = element("span", "prompt-badge");
  private readonly agent = element("span", "prompt-agent");
  private readonly input = element("input", "prompt-input");
  private mode: Mode = "auto";

  constructor(private readonly options: PromptLineOptions) {
    const row = element("div", "prompt-row");
    const caret = element("span", "prompt-caret");
    caret.textContent = "›";
    row.append(
      this.cwd,
      this.status,
      this.agent,
      this.badge,
      caret,
      this.input,
    );
    this.element.append(this.notice, this.hints, row);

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

  setCwd(text: string): void {
    this.cwd.textContent = text;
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
    this.input.setRangeText(
      text,
      this.input.selectionStart ?? 0,
      this.input.selectionEnd ?? 0,
      "end",
    );
    this.updateBadge();
  }

  private onKeyDown(event: KeyboardEvent): void {
    const { key, ctrlKey } = event;
    if (key === "Enter") this.submit();
    else if (key === "ArrowUp")
      this.replaceLine(this.options.history.previous(this.input.value));
    else if (key === "ArrowDown") this.replaceLine(this.options.history.next());
    else if (key === "Tab") void this.completeToken();
    else if (ctrlKey && key === "c") {
      if (this.input.value) this.clearLine();
      else this.options.onInterrupt();
    } else if (ctrlKey && key === " ") this.setMode(NEXT_MODE[this.mode]);
    else if (key === "Escape") this.escape();
    else return;
    event.preventDefault();
  }

  private submit(): void {
    const line = this.input.value;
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

  /** Shows clickable choices above the input; cleared like completion hints. */
  showChoices(
    title: string,
    choices: readonly { label: string; pick: () => void }[],
  ): void {
    const heading = document.createElement("div");
    heading.textContent = title;
    const buttons = choices.map(({ label, pick }) => {
      const button = document.createElement("button");
      button.type = "button";
      button.className = "prompt-choice";
      button.textContent = label;
      button.addEventListener("click", () => {
        this.clearHints();
        pick();
      });
      return button;
    });
    this.hints.replaceChildren(heading, ...buttons);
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
