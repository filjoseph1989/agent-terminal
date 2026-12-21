// Connects the terminal, the shell integration and the prompt line.
//
// States:
//   starting / raw  prompt line hidden, keys go straight to the shell (before the first
//                   prompt, or when the shell has no integration)
//   idle            shell is at its prompt; the prompt line takes input
//   running         a command is running; keys go straight to it (vim, less, Ctrl+C…)
import { runBuiltin, type ViewRequest } from "./builtins";
import { EditorPanel } from "./EditorPanel";
import { History } from "./history";
import { appInfo, completePath, isReadError, readFile } from "./ipc";
import { createLayout } from "./layout";
import { displayPath } from "./paths";
import { PromptLine } from "./PromptLine";
import { route, type Mode } from "./router";
import { attachShellIntegration } from "./shellIntegration";
import { createTerminal } from "./TerminalView";

export async function startApp(root: HTMLElement): Promise<void> {
  const { launchDir, home } = await appInfo();
  let cwd = launchDir;
  let commands = new Set<string>();
  let idle = false;

  const pane = document.createElement("div");
  pane.className = "terminal-pane";

  const isShellCommand = (word: string): boolean => commands.has(word);
  const prompt = new PromptLine({
    history: new History(localStorage, `history:${launchDir}`),
    preview: (line, mode) =>
      route(line, { mode, isShellCommand })?.kind ?? null,
    complete: (token) => completePath(cwd, token),
    onSubmit: (line, mode) => {
      submit(line, mode);
    },
    onEscape: () => {
      editor.close();
    },
  });
  const editor = new EditorPanel(() => {
    if (idle) prompt.focus();
  });
  prompt.setCwd(displayPath(cwd, home));
  prompt.hide();
  const layout = createLayout(root);
  layout.main.append(pane, prompt.element);
  layout.attachPanel(editor.element);

  const session = await createTerminal(pane, {
    beforeSpawn: (term) => {
      attachShellIntegration(term, {
        promptStart: () => {
          setIdle(true);
        },
        commandStart: () => {
          setIdle(false);
        },
        commandDone: (code) => {
          prompt.setExitCode(code);
        },
        cwd: (path) => {
          cwd = path;
          prompt.setCwd(displayPath(path, home));
        },
        commands: (names) => {
          commands = new Set(names);
        },
      });
    },
    onExit: () => {
      idle = false;
      prompt.hide();
    },
  });
  const { term } = session;

  function setIdle(value: boolean): void {
    idle = value;
    term.options.disableStdin = value;
    if (value) {
      prompt.show();
      prompt.focus();
    } else {
      prompt.hide();
      term.focus();
    }
  }

  // While idle, typing into the terminal area moves to the prompt line. Cmd shortcuts
  // (copy, select all) still reach the terminal.
  term.attachCustomKeyEventHandler((event) => {
    if (!idle || event.type !== "keydown" || event.metaKey) return true;
    prompt.focus();
    if (event.key.length === 1 && !event.ctrlKey && !event.altKey)
      prompt.insert(event.key);
    return false;
  });

  function submit(line: string, mode: Mode): void {
    const target = route(line, { mode, isShellCommand });
    if (!target) {
      session.send("\r");
      return;
    }
    switch (target.kind) {
      case "shell":
        session.send(`${target.text}\r`);
        break;
      case "builtin":
        runBuiltin(target.text, {
          clearScreen: () => {
            term.clear();
          },
          getMode: () => prompt.currentMode,
          setMode: (next) => {
            prompt.setMode(next);
          },
          openFile: (request) => {
            void openFile(request);
          },
          closeFile: () => {
            editor.close();
          },
          notify: (message, tone) => {
            prompt.notify(message, tone);
          },
        });
        break;
      case "agent":
        prompt.notify(`Claude arrives in Phase 5. You asked: ${target.text}`);
        break;
    }
  }

  async function openFile({ path, line, force }: ViewRequest): Promise<void> {
    try {
      await editor.open(await readFile(cwd, path, force), line);
    } catch (err) {
      prompt.notify(isReadError(err) ? err.message : String(err), "error");
    }
  }

  term.focus();
}
