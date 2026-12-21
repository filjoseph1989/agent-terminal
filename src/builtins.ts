// Commands the app handles itself instead of the shell.
import type { Mode } from "./router";

export interface ViewRequest {
  path: string;
  /** 1-based line to scroll to. */
  line?: number;
  /** Open even when the file is outside the project folder. */
  force: boolean;
}

export interface BuiltinContext {
  clearScreen: () => void;
  getMode: () => Mode;
  setMode: (mode: Mode) => void;
  openFile: (request: ViewRequest) => void;
  closeFile: () => void;
  /** Lists uncommitted files to pick from. */
  listChanges: () => void;
  /** Ends the Claude session and starts a fresh one. */
  restartAgent: () => void;
  /** Runs `text` in the shell, for built-ins that shadow a real command. */
  runShell: (text: string) => void;
  notify: (message: string, tone?: "info" | "error") => void;
}

const MODES: readonly Mode[] = ["auto", "shell", "agent"];
const isMode = (value: string): value is Mode =>
  (MODES as readonly string[]).includes(value);

/** Built-ins that later phases implement, with the phase that adds them. */
const COMING: Readonly<Record<string, number>> = {
  edit: 8,
};

const VIEW_USAGE = "Usage: view [-f] <file>[:line]";

/** Parses `view` arguments. The path is the rest of the line, so spaces need no escaping. */
export function parseView(args: string): ViewRequest | null {
  let rest = args.trim();
  const force = /^-f(\s|$)/.test(rest);
  if (force) rest = rest.slice(2).trim();
  rest = rest.replace(/\\ /g, " ");
  if (!rest) return null;

  const withLine = /^(.+):(\d+)$/.exec(rest);
  if (withLine?.[1] && withLine[2]) {
    return { path: withLine[1], line: Number(withLine[2]), force };
  }
  return { path: rest, force };
}

export function runBuiltin(text: string, ctx: BuiltinContext): void {
  const trimmed = text.trim();
  const name = trimmed.split(/\s+/, 1)[0] ?? "";
  const args = trimmed.slice(name.length).trim();

  switch (name) {
    case "clear":
      ctx.clearScreen();
      return;
    case "view": {
      const request = parseView(args);
      if (request) ctx.openFile(request);
      else ctx.notify(VIEW_USAGE, "error");
      return;
    }
    case "diff":
      // With arguments it's the real `diff` command.
      if (args) ctx.runShell(trimmed);
      else ctx.listChanges();
      return;
    case "clear-agent":
      ctx.restartAgent();
      return;
    case "close":
      ctx.closeFile();
      return;
    case "mode": {
      if (!args) ctx.notify(`Mode: ${ctx.getMode()}`);
      else if (isMode(args)) ctx.setMode(args);
      else
        ctx.notify(`Unknown mode "${args}". Use ${MODES.join(", ")}.`, "error");
      return;
    }
    default: {
      const phase = COMING[name];
      ctx.notify(
        phase === undefined
          ? `Unknown built-in "${name}".`
          : `\`${name}\` arrives in Phase ${phase}.`,
        phase === undefined ? "error" : "info",
      );
    }
  }
}
