// Reads the escape sequences sent by `src-tauri/shell-integration/zsh/integration.zsh`.
import type { IDisposable, Terminal } from "@xterm/xterm";

export interface ShellEvents {
  promptStart: () => void;
  commandStart: () => void;
  /** `null` when the shell didn't report a code. */
  commandDone: (exitCode: number | null) => void;
  cwd: (path: string) => void;
  commands: (names: string[]) => void;
}

const OSC_CWD = 7;
const OSC_SEMANTIC_PROMPT = 133;
const OSC_AGENT_TERMINAL = 6973;

/** Extracts the path from an OSC 7 `file://host/path` payload. */
export function parseCwd(data: string): string | null {
  const match = /^file:\/\/[^/]*(\/.*)$/.exec(data);
  if (!match?.[1]) return null;
  try {
    return decodeURIComponent(match[1]);
  } catch {
    return null;
  }
}

export function attachShellIntegration(
  term: Terminal,
  events: ShellEvents,
): IDisposable[] {
  return [
    term.parser.registerOscHandler(OSC_SEMANTIC_PROMPT, (data) => {
      const [kind, code] = data.split(";");
      if (kind === "A") events.promptStart();
      else if (kind === "C") events.commandStart();
      else if (kind === "D") {
        const exit = Number.parseInt(code ?? "", 10);
        events.commandDone(Number.isNaN(exit) ? null : exit);
      }
      return true;
    }),
    term.parser.registerOscHandler(OSC_CWD, (data) => {
      const path = parseCwd(data);
      if (path) events.cwd(path);
      return true;
    }),
    term.parser.registerOscHandler(OSC_AGENT_TERMINAL, (data) => {
      const [kind, ...rest] = data.split(";");
      if (kind === "commands")
        events.commands(rest.join(";").split(" ").filter(Boolean));
      return true;
    }),
  ];
}
