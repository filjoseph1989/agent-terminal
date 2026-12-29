// Connects the terminal, the shell integration and the prompt line.
//
// States:
//   starting / raw  prompt line hidden, keys go straight to the shell (before the first
//                   prompt, or when the shell has no integration)
//   idle            shell is at its prompt; the prompt line takes input
//   running         a command is running; keys go straight to it (vim, less, Ctrl+C…)
import { getVersion } from "@tauri-apps/api/app";
import { openUrl } from "@tauri-apps/plugin-opener";

import { agentSignal, hookName } from "./agentEvents";
import { AgentPane, StartCancelled } from "./AgentPane";
import { runBuiltin, type ViewRequest } from "./builtins";
import { CommandPalette, type PaletteItem } from "./CommandPalette";
import { EditorPanel } from "./EditorPanel";
import { FileList } from "./fileList";
import { countEntries, type LsRequest } from "./listing";
import { setAppearance } from "./appearance";
import {
  fontSize,
  initFontSize,
  nextFontSize,
  setBaseFontSize,
  setFontSize,
} from "./fontSize";
import { History } from "./history";
import { RecentFiles } from "./recentFiles";
import { DEFAULT_SETTINGS_TEXT, parseSettings } from "./settings";
import {
  appInfo,
  ensureSettings,
  completePath,
  type FileContents,
  gitChangedFiles,
  projectFiles,
  gitMarkers,
  hasClaudeSession,
  isFileError,
  listDir,
  type DirEntry,
  onAgentHook,
  closeReady,
  onSaveBeforeClose,
  onFileChanged,
  readFile,
  saveImage,
  writeFile,
  unwatchFile,
  watchFile,
} from "./ipc";
import { createLayout } from "./layout";
import { displayPath, relativePath, resolvePath, shellQuote } from "./paths";
import { editRequest, propose, type EditRequest } from "./proposedEdit";
import { showPathMenu } from "./pathMenu";
import { CANCELLED, PromptLine, type AgentStatus } from "./PromptLine";
import { isPlainCd, route, type Mode } from "./router";
import { attachShellIntegration } from "./shellIntegration";
import { createTerminal } from "./TerminalView";
import { TitleBar } from "./titleBar";
import { welcome } from "./welcome";

/** How long the terminal must be quiet before the app draws into it. */
const QUIET_MS = 40;

function logError(err: unknown): void {
  console.error(err);
}

export async function startApp(root: HTMLElement): Promise<void> {
  initFontSize();
  const [{ launchDir, home }, version] = await Promise.all([
    appInfo(),
    getVersion(),
  ]);
  let cwd = launchDir;
  let commands = new Set<string>();
  let idle = false;
  /** Set by a folder click or a plain `cd`: list the folder once `cd` has succeeded. */
  let listAfterCd = false;
  let lastOutputAt = 0;

  const pane = document.createElement("div");
  pane.className = "terminal-pane";
  const recentFiles = new RecentFiles(localStorage, `recent:${launchDir}`);
  // Settings apply before the terminals and editor are made, so they start in the
  // right theme and font; problems are reported once the prompt line exists.
  let settingsPath: string | null = null;
  let settingsReport = "";
  try {
    settingsPath = await ensureSettings(DEFAULT_SETTINGS_TEXT);
    settingsReport = await loadSettings(settingsPath);
  } catch (err) {
    settingsReport = String(err);
  }
  const palette = new CommandPalette();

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
  const editor = new EditorPanel({
    onClose: () => {
      previewPath = null;
      fileList.setOpenPaths([]);
      unwatchFile().catch(logError);
      if (idle) prompt.focus();
    },
    onSave: (path, text, base) => saveFile(path, text, base),
    onOpenLink: (target) => {
      if (target.kind === "web") openUrl(target.url).catch(logError);
      else void openFile({ path: target.path, force: true, editable: true });
    },
    onPasteImage: async (path, image) => {
      try {
        return await saveImage(path, image);
      } catch (err) {
        prompt.notify(
          `Image not pasted: ${isFileError(err) ? err.message : String(err)}`,
          "error",
        );
        return null;
      }
    },
    onReload: (path) => {
      void openFile({ path, force: true, editable: true });
    },
  });
  // Close button, ⌘W and ⌘Q save unsaved edits first; on failure the window stays open.
  await onSaveBeforeClose(() => {
    editor
      .prepareToClose()
      .catch((err: unknown) => {
        logError(err);
        return true;
      })
      .then((close) => closeReady(!close))
      .catch(logError);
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
  const agent = new AgentPane(
    () => cwd,
    async (dir) => {
      // Nothing to continue: start new without asking.
      if (!(await hasClaudeSession(dir).catch(() => false))) return false;
      // The prompt line is hidden while a command runs; continue, the usual choice.
      if (!idle) return true;
      const answer = await prompt.choose(
        "Claude has an earlier session in this folder.",
        [
          { label: "Continue last session", key: "Enter", keyLabel: "⏎" },
          { label: "New session", key: "n", keyLabel: "N" },
        ],
        { cancellable: true },
      );
      return answer === CANCELLED ? null : answer === 0;
    },
    () => {
      setAgentStatus("off");
      if (idle && !agent.isVisible) prompt.focus();
    },
  );
  await onAgentHook(({ ptyId, event }) => {
    if (ptyId !== agent.ptyId) return;
    agent.markReady();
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

  const titleBar = new TitleBar("Agent Terminal");
  /** Shows the current folder in the title bar. */
  const showCwd = (): void => {
    titleBar.setInfo(displayPath(cwd, home));
  };
  showCwd();
  prompt.hide();
  const layout = createLayout(root);
  layout.main.append(pane);
  layout.attachBottom(agent.element);
  layout.attachSide(editor.element);
  layout.attachHeader(titleBar.element);
  layout.attachFooter(prompt.element);
  if (settingsReport) prompt.notify(settingsReport, "error");
  // The settings file may have been edited in another app or window.
  window.addEventListener("focus", reloadSettings);
  root.append(palette.element);

  // App shortcuts, caught before the terminals and editor see them:
  // Cmd+J shows or hides the Claude pane (starting it on first use); Cmd +/−/0 sets text size.
  window.addEventListener(
    "keydown",
    (event) => {
      if (!event.metaKey || event.ctrlKey || event.altKey) return;
      if (event.key === ",") {
        event.preventDefault();
        openSettings();
        return;
      }
      if (event.key === "k") {
        event.preventDefault();
        if (palette.isOpen) palette.close();
        else openPalette();
        return;
      }
      if (event.key === "j") {
        event.preventDefault();
        toggleAgent();
        return;
      }
      const size = nextFontSize(fontSize(), event.key);
      if (size !== null) {
        event.preventDefault();
        setFontSize(size);
      }
    },
    { capture: true },
  );

  const session = await createTerminal(pane, {
    beforeSpawn: (term) => {
      term.write(welcome(version, new Date().getHours()));
      attachShellIntegration(term, {
        promptStart: () => {
          setIdle(true);
          // After a folder click or a plain `cd`, list the new folder once the prompt has drawn.
          if (listAfterCd) {
            listAfterCd = false;
            whenQuiet(() => {
              void listFiles({ targets: [] }, "ls");
            });
          }
        },
        commandStart: () => {
          setIdle(false);
        },
        commandDone: (code) => {
          prompt.setExitCode(code);
          // A failed `cd` (no such folder) leaves the error on screen instead of a list.
          if (code) listAfterCd = false;
        },
        cwd: (path) => {
          // Reported after every command; only a real change clears the title bar's counts.
          if (path === cwd) return;
          cwd = path;
          showCwd();
        },
        commands: (names) => {
          commands = new Set(names);
        },
      });
    },
    onOutput: () => {
      lastOutputAt = performance.now();
    },
    onExit: () => {
      idle = false;
      prompt.hide();
    },
  });
  const { term } = session;
  const fileList = new FileList(term);

  // Right-click on a name in an `ls` or `diff` list: copy-path menu. Elsewhere the
  // usual menu shows.
  pane.addEventListener(
    "contextmenu",
    (event) => {
      const path = fileList.hoveredPath;
      if (!path) return;
      event.preventDefault();
      showPathMenu(
        path,
        cwd,
        (text) => {
          prompt.notify(`Copied ${text}`);
        },
        (err) => {
          prompt.notify(String(err), "error");
        },
      ).catch(logError);
    },
    { capture: true },
  );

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
    if (event.key.length === 1 && !event.ctrlKey && !event.altKey) {
      // The browser would type this key again into the now-focused prompt ("ls" → "lls").
      event.preventDefault();
      prompt.insert(event.key);
    }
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
        listAfterCd = isPlainCd(target.text);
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
          listFiles: (request, command) => {
            void listFiles(request, command);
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
        if (!agent.isReady)
          prompt.notify(
            "Claude is starting. If it asks a question, answer it in the Claude pane; your message is sent once it's ready.",
          );
        agent
          .ask(target.text)
          .then(() => {
            if (idle) prompt.focus();
          })
          .catch((err: unknown) => {
            // Cancelled at the continue-or-new question: nothing was sent, so the
            // line comes back to edit or run as a command.
            if (err instanceof StartCancelled) {
              prompt.notify("");
              prompt.restore(line);
              return;
            }
            prompt.notify(`Could not reach Claude: ${String(err)}`, "error");
          });
        break;
    }
  }

  /** ⌘J: shows or hides the Claude pane, starting `claude` on first use. */
  function toggleAgent(): void {
    agent.toggle().catch((err: unknown) => {
      if (err instanceof StartCancelled) {
        if (idle) prompt.focus();
        return;
      }
      prompt.notify(`Could not start Claude: ${String(err)}`, "error");
    });
  }

  /** Lists files on a cleared screen, so only the newest list is ever shown. */
  async function listFiles(request: LsRequest, command: string): Promise<void> {
    try {
      const listings = await listDir(cwd, request.targets);
      // A command may have started meanwhile; never write into its output.
      if (!idle) return;
      term.clear();
      const [only] = listings;
      if (listings.length === 1 && only?.target === "." && !only.error)
        titleBar.setInfo(
          `${displayPath(cwd, home)} · ${countEntries(only.entries)}`,
        );
      fileList.showListings(command, listings, openEntry);
    } catch (err) {
      prompt.notify(`ls: ${String(err)}`, "error");
    }
  }

  /** A click in the list: folders are entered (and listed), files open in the editor. */
  function openEntry(entry: DirEntry): void {
    if (!idle) {
      prompt.notify("A command is running. Try again when it finishes.");
      return;
    }
    if (entry.kind === "dir") {
      // The full path, so the click lands exactly there even if our idea of the
      // current folder were out of date.
      listAfterCd = true;
      session.send(`cd -- ${shellQuote(entry.path)}\r`);
    } else if (entry.kind === "other") {
      prompt.notify(
        `${entry.name} isn't a file or folder the editor can open.`,
      );
    } else {
      void openFile({ path: entry.path, force: true, editable: true });
    }
  }

  /** Runs `action` once the terminal has had no output for a moment (max 1 s). */
  function whenQuiet(action: () => void): void {
    const started = performance.now();
    const check = (): void => {
      const now = performance.now();
      if (now - lastOutputAt >= QUIET_MS || now - started >= 1000) action();
      else setTimeout(check, QUIET_MS);
    };
    setTimeout(check, QUIET_MS);
  }

  /** ⌘K: actions and recent files at once; the project's files once git has listed them. */
  function openPalette(): void {
    const action = (
      label: string,
      run: () => void,
      hint?: string,
    ): PaletteItem => ({ kind: "action", label, hint, run });
    const builtin = (label: string, command: string, hint?: string) =>
      action(
        label,
        () => {
          submit(command, "auto");
        },
        hint,
      );
    const fontStep = (label: string, key: string, hint: string) =>
      action(
        label,
        () => {
          const size = nextFontSize(fontSize(), key);
          if (size !== null) setFontSize(size);
        },
        hint,
      );
    const open = (path: string) => () => {
      void openFile({ path, force: true, editable: true });
    };
    const recent = recentFiles.list.map((path): PaletteItem => ({
      kind: "recent",
      label: shownPath(path),
      run: open(path),
    }));
    palette.open([
      ...recent,
      action("Toggle Claude pane", toggleAgent, "⌘J"),
      builtin("New Claude session", "clear-agent", "clear-agent"),
      builtin("Show uncommitted changes", "diff", "diff"),
      builtin("List files", "ls", "ls"),
      builtin("Clear screen", "clear", "clear"),
      action(
        "Close editor",
        () => {
          editor.close();
        },
        "Esc",
      ),
      ...(["auto", "shell", "agent"] as const).map((mode) =>
        action(
          `Mode: ${mode}`,
          () => {
            prompt.setMode(mode);
          },
          mode === "auto" ? "Ctrl+Space" : undefined,
        ),
      ),
      action("Open settings", openSettings, "⌘,"),
      fontStep("Bigger text", "=", "⌘+"),
      fontStep("Smaller text", "-", "⌘−"),
      fontStep("Reset text size", "0", "⌘0"),
    ]);
    const known = new Set(recentFiles.list);
    const folder = cwd;
    projectFiles(folder)
      .then((files) => {
        // The folder may have changed, or the palette closed, meanwhile.
        if (folder !== cwd) return;
        palette.addItems(
          files
            .filter((file) => !known.has(`${folder}/${file}`))
            .map((file): PaletteItem => ({
              kind: "file",
              label: file,
              run: open(file),
            })),
        );
      })
      .catch(logError);
  }

  /** A path for the palette: relative inside the current folder, else with `~`. */
  function shownPath(path: string): string {
    const relative = relativePath(cwd, path);
    return relative.startsWith("..") ? displayPath(path, home) : relative;
  }

  async function openFile({
    path,
    line,
    force,
    editable,
  }: ViewRequest): Promise<void> {
    try {
      const file = await readFile(cwd, path, force);
      // Reload (same file) is the one way to drop unsaved edits without closing.
      if (file.path !== editor.path) await editor.flush();
      if (editor.isDirty && file.path !== editor.path) {
        prompt.notify(
          "The editor has edits that couldn't be saved. Retry ⌘S or close (Esc twice) first.",
          "error",
        );
        return;
      }
      const markers = file.image ? null : await gitMarkers(file.path);
      await editor.open(file, markers, { line, editable });
      fileList.setOpenPaths([file.path, resolvePath(cwd, path)]);
      recentFiles.add(file.path);
      await watchFile(file.path);
    } catch (err) {
      // A recent file that's gone: drop it from the palette.
      if (isFileError(err) && err.kind === "notFound") recentFiles.remove(path);
      prompt.notify(isFileError(err) ? err.message : String(err), "error");
    }
  }

  /**
   * Reads and applies the settings file. Returns what to tell the user: its problems,
   * or "" when it's fine.
   */
  async function loadSettings(path: string): Promise<string> {
    const file = await readFile(home, path, true);
    const { settings, problems } = parseSettings(file.text);
    setAppearance(settings.theme, settings.fontFamily);
    setBaseFontSize(settings.fontSize);
    return problems.length ? `settings.json: ${problems.join("; ")}` : "";
  }

  /** Applies the settings file again (saved, or maybe edited elsewhere). */
  function reloadSettings(): void {
    if (!settingsPath) return;
    loadSettings(settingsPath)
      .then((report) => {
        // Say it once, not on every window focus.
        if (report === settingsReport) return;
        settingsReport = report;
        prompt.notify(report || "Settings applied.", report ? "error" : "info");
      })
      .catch(logError);
  }

  /** ⌘, : the settings file in the editor; saving it applies it. */
  function openSettings(): void {
    if (settingsPath)
      void openFile({ path: settingsPath, force: true, editable: true });
    else prompt.notify(settingsReport || "No settings file.", "error");
  }

  async function saveFile(
    path: string,
    text: string,
    base: string | null,
  ): Promise<void> {
    try {
      await writeFile(path, text, base);
      if (path === editor.path) editor.markSaved(text);
      if (path === settingsPath) reloadSettings();
    } catch (err) {
      if (isFileError(err) && err.kind === "conflict") editor.showConflict();
      else
        prompt.notify(
          `Not saved: ${isFileError(err) ? err.message : String(err)}`,
          "error",
        );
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
      if (isFileError(err) && err.kind === "notFound") editor.markDeleted();
      else logError(err);
    }
  }

  /** Opens Claude's proposed edit in the editor while Claude waits for permission. */
  async function previewEdit(request: EditRequest): Promise<void> {
    // Never replace the user's unsaved edits; Claude's prompt still shows the change.
    await editor.flush();
    if (editor.isDirty) {
      prompt.notify(
        "Claude wants to edit a file, but the editor has unsaved edits: no preview.",
      );
      return;
    }
    const step = ++previewStep;
    let current: FileContents;
    try {
      current = await readFile(cwd, request.filePath, true);
    } catch (err) {
      if (!isFileError(err) || err.kind !== "notFound") {
        prompt.notify(
          `Can't preview Claude's edit: ${isFileError(err) ? err.message : String(err)}`,
        );
        return;
      }
      // A new file: compare against nothing.
      const display = displayPath(request.filePath, home);
      current = {
        path: request.filePath,
        display,
        text: "",
        plain: false,
        image: false,
      };
    }
    if (step !== previewStep) return;
    // An image (e.g. an SVG Claude rewrites) has no text here to compare against.
    if (current.image) return;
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

  /**
   * `diff` with no arguments: clears the screen and lists uncommitted files in the
   * terminal. The list stays, so you can click through the changes one by one.
   */
  async function listChanges(): Promise<void> {
    try {
      const files = await gitChangedFiles(cwd);
      if (files.length === 0) {
        prompt.notify("No uncommitted changes.");
        return;
      }
      // A command may have started meanwhile; never write into its output.
      if (!idle) return;
      term.clear();
      fileList.showChanges("diff", files, (file) => {
        void openFile({ path: file.path, force: true });
      });
    } catch (err) {
      // Usually "not inside a git repository": a hint, not a failure.
      prompt.notify(String(err));
    }
  }

  term.focus();
}
