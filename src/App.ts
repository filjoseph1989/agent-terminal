// Connects the terminal, the shell integration and the prompt line.
//
// States:
//   starting / raw  prompt line hidden, keys go straight to the shell (before the first
//                   prompt, or when the shell has no integration)
//   idle            shell is at its prompt; the prompt line takes input
//   running         a command is running; keys go straight to it (vim, less, Ctrl+C…)
import { agentSignal, hookName } from "./agentEvents";
import { AgentPane } from "./AgentPane";
import { runBuiltin, type ViewRequest } from "./builtins";
import { EditorPanel } from "./EditorPanel";
import { History } from "./history";
import {
  appInfo,
  completePath,
  type FileContents,
  gitChangedFiles,
  gitMarkers,
  isReadError,
  onAgentHook,
  onFileChanged,
  readFile,
  unwatchFile,
  watchFile,
} from "./ipc";
import { createLayout } from "./layout";
import { displayPath } from "./paths";
import { editRequest, propose, type EditRequest } from "./proposedEdit";
import { PromptLine, type AgentStatus } from "./PromptLine";
import { route, type Mode } from "./router";
import { attachShellIntegration } from "./shellIntegration";
import { createTerminal } from "./TerminalView";

function logError(err: unknown): void {
  console.error(err);
}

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
    onInterrupt: () => {
      if (agentStatus === "working" || agentStatus === "waiting")
        agent.interrupt();
    },
  });
  /** The file shown as a proposed edit, until Claude applies it or the user says no. */
  let previewPath: string | null = null;
  /** Bumped by every preview start or end; async work checks it so only the latest wins. */
  let previewStep = 0;
  const editor = new EditorPanel(() => {
    previewPath = null;
    unwatchFile().catch(logError);
    if (idle) prompt.focus();
  });
  await onFileChanged((path) => {
    // During a preview a change means Claude applied the edit: show the real file.
    if (path === previewPath) void endPreview();
    else if (path === editor.path) void refreshFile(path);
  });

  let agentStatus: AgentStatus = "off";
  const setAgentStatus = (status: AgentStatus): void => {
    agentStatus = status;
    prompt.setAgentStatus(status);
  };
  const agent = new AgentPane(() => {
    setAgentStatus("off");
  });
  await onAgentHook(({ ptyId, event }) => {
    if (ptyId !== agent.ptyId) return;
    const signal = agentSignal(event);
    if (!signal) return;
    // A new turn, the end of a turn, or a new permission request all mean the previewed
    // edit was answered (approval also shows up as a file change; "no" only like this).
    // Not a notification: Claude sends one a few seconds into the same wait.
    if (
      previewPath &&
      (signal.kind !== "needsInput" || hookName(event) === "PermissionRequest")
    ) {
      void endPreview();
    }
    switch (signal.kind) {
      case "working":
        setAgentStatus("working");
        break;
      case "needsInput":
        // Claude's own prompt asks the question; bring it into view and give it the keys.
        setAgentStatus("waiting");
        agent.show();
        agent.focus();
        prompt.notify(`Claude: ${signal.reason} Answer in the Claude pane.`);
        {
          const request = editRequest(event);
          if (request) void previewEdit(request);
        }
        break;
      case "idle":
        setAgentStatus("idle");
        if (idle) prompt.focus();
        break;
    }
  });

  prompt.setCwd(displayPath(cwd, home));
  prompt.hide();
  const layout = createLayout(root);
  layout.main.append(pane, prompt.element);
  layout.attachBottom(agent.element, prompt.element);
  layout.attachSide(editor.element);

  // Cmd+J shows or hides the Claude pane (starting it on first use).
  window.addEventListener(
    "keydown",
    (event) => {
      if (!event.metaKey || event.key !== "j") return;
      event.preventDefault();
      agent.toggle().catch((err: unknown) => {
        prompt.notify(`Could not start Claude: ${String(err)}`, "error");
      });
    },
    { capture: true },
  );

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
          listChanges: () => {
            void listChanges();
          },
          restartAgent: () => {
            setAgentStatus("off");
            agent.restart().catch(logError);
          },
          runShell: (text) => {
            session.send(`${text}\r`);
          },
          notify: (message, tone) => {
            prompt.notify(message, tone);
          },
        });
        break;
      case "agent":
        agent.ask(target.text).catch((err: unknown) => {
          prompt.notify(`Could not reach Claude: ${String(err)}`, "error");
        });
        break;
    }
  }

  async function openFile({ path, line, force }: ViewRequest): Promise<void> {
    try {
      const file = await readFile(cwd, path, force);
      await editor.open(file, await gitMarkers(file.path), line);
      await watchFile(file.path);
    } catch (err) {
      prompt.notify(isReadError(err) ? err.message : String(err), "error");
    }
  }

  /** Reloads the open file after it, or its git state, changed on disk. */
  async function refreshFile(path: string): Promise<void> {
    try {
      // The file was already allowed when opened, so skip the project-folder check.
      const [file, markers] = await Promise.all([
        readFile(cwd, path, true),
        gitMarkers(path),
      ]);
      if (path === editor.path) editor.refresh(file, markers);
    } catch (err) {
      if (path !== editor.path) return;
      if (isReadError(err) && err.kind === "notFound") editor.markDeleted();
      else logError(err);
    }
  }

  /** Opens Claude's proposed edit in the editor while Claude waits for permission. */
  async function previewEdit(request: EditRequest): Promise<void> {
    const step = ++previewStep;
    let current: FileContents;
    try {
      current = await readFile(cwd, request.filePath, true);
    } catch (err) {
      if (!isReadError(err) || err.kind !== "notFound") {
        prompt.notify(
          `Can't preview Claude's edit: ${isReadError(err) ? err.message : String(err)}`,
        );
        return;
      }
      // A new file: compare against nothing.
      const display = displayPath(request.filePath, home);
      current = { path: request.filePath, display, text: "", plain: false };
    }
    if (step !== previewStep) return;
    const proposal = propose(request, current.text);
    if (!proposal.ok) {
      prompt.notify(`Can't preview Claude's edit: ${proposal.reason}.`);
      return;
    }
    previewPath = current.path;
    await editor.preview(current, proposal.text);
    // Watching lets the panel switch to the real file as soon as Claude writes it.
    await watchFile(current.path).catch(logError);
  }

  /** Leaves preview mode, showing the file as it is on disk (or closing a never-created one). */
  async function endPreview(): Promise<void> {
    const path = previewPath;
    const step = ++previewStep;
    previewPath = null;
    if (!path || editor.path !== path) return;
    try {
      const file = await readFile(cwd, path, true);
      const markers = await gitMarkers(file.path);
      if (step === previewStep) await editor.open(file, markers);
    } catch {
      if (step === previewStep) editor.close();
    }
  }

  async function listChanges(): Promise<void> {
    try {
      const files = await gitChangedFiles(cwd);
      if (files.length === 0) {
        prompt.notify("No uncommitted changes.");
        return;
      }
      prompt.showChoices(
        `${files.length} changed file${files.length === 1 ? "" : "s"}. Click one to view it:`,
        files.map((file) => ({
          label: `${file.status.trim()} ${file.display}`,
          pick: () => {
            void openFile({ path: file.path, force: true });
          },
        })),
      );
    } catch (err) {
      prompt.notify(String(err), "error");
    }
  }

  term.focus();
}
