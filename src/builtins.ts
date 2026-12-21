// Commands the app handles itself instead of the shell.
import type { Mode } from "./router";

export interface BuiltinContext {
  clearScreen: () => void;
  getMode: () => Mode;
  setMode: (mode: Mode) => void;
  notify: (message: string, tone?: "info" | "error") => void;
}

const MODES: readonly Mode[] = ["auto", "shell", "agent"];
const isMode = (value: string): value is Mode =>
  (MODES as readonly string[]).includes(value);

/** Built-ins that later phases implement, with the phase that adds them. */
const COMING: Readonly<Record<string, number>> = {
  view: 3,
  edit: 8,
  diff: 4,
  "clear-agent": 5,
};

export function runBuiltin(text: string, ctx: BuiltinContext): void {
  const [name = "", ...args] = text.trim().split(/\s+/);

  switch (name) {
    case "clear":
      ctx.clearScreen();
      return;
    case "mode": {
      const wanted = args[0];
      if (wanted === undefined) ctx.notify(`Mode: ${ctx.getMode()}`);
      else if (isMode(wanted)) ctx.setMode(wanted);
      else
        ctx.notify(
          `Unknown mode "${wanted}". Use ${MODES.join(", ")}.`,
          "error",
        );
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
