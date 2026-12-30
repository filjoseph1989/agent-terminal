// Connects the split panes' terminals, the shell integration and the prompt line.
//
// The prompt line, editor and Claude pane are shared; they act on the active pane.
// Each pane's states:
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
import { crashLogHasNews } from "./crashLog";
import { EditorPanel } from "./EditorPanel";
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
import {
  DEFAULT_SETTINGS,
  DEFAULT_SETTINGS_TEXT,
  parseSettings,
  type Settings,
} from "./settings";
import {
  actionFor,
  formatShortcut,
  keymap,
  matches,
  type ShortcutAction,
} from "./shortcuts";
import {
  appInfo,
  ensureSettings,
  completePath,
  type FileContents,
  gitBranchLines,
  gitChangedFiles,
  isChangedFolder,
  projectFiles,
  gitMarkers,
  hasClaudeSession,
  isFileError,
  listDir,
  type DirEntry,
  onAgentHook,
  closeReady,
  closeWindow,
  crashLogInfo,
  onClosePane,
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
import { neighbor, type Direction } from "./paneNavigation";
import { ShellPane, type ShellPaneEvents } from "./ShellPane";
import { LayoutStore, type SavedLayout } from "./savedLayout";
import { SplitView, type SplitDirection } from "./splitView";
import { TitleBar } from "./titleBar";
import { welcome } from "./welcome";

/** The move-to-pane shortcuts' directions. */
const PANE_DIRECTIONS = {
  paneLeft: "left",
  paneRight: "right",
  paneUp: "up",
  paneDown: "down",
} as const satisfies Partial<Record<ShortcutAction, Direction>>;

/** A dial with its needle, for the Usage button. */
const GAUGE_ICON = ["M2.5 12a5.5 5.5 0 1 1 11 0", "M8 12l2.5-3"];

function logError(err: unknown): void {
  console.error(err);
}

export async function startApp(root: HTMLElement): Promise<void> {
  initFontSize();
  const [{ launchDir, home }, version] = await Promise.all([
    appInfo(),
    getVersion(),
  ]);
  const recentFiles = new RecentFiles(localStorage, `recent:${launchDir}`);
  /** The settings file as last applied, and its shortcuts. */
  let currentSettings: Settings = DEFAULT_SETTINGS;
  let keys = keymap(DEFAULT_SETTINGS.keybindings);
  const layoutStore = new LayoutStore(localStorage, `layout:${launchDir}`);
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

  const isShellCommand = (word: string): boolean => active.commands.has(word);
  const prompt = new PromptLine({
    history: new History(localStorage, `history:${launchDir}`),
    preview: (line, mode) =>
      route(line, { mode, isShellCommand })?.kind ?? null,
    complete: (token) => completePath(active.cwd, token),
    onSubmit: (line, mode) => {
      submit(line, mode);
    },
    onEscape: () => {
      editor.close();
    },
    isModeKey: (event) => matches(keys.switchMode, event),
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
      setOpenPaths([]);
      unwatchFile().catch(logError);
      if (active.idle) prompt.focus();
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
    () => active.cwd,
    async (dir) => {
      // Nothing to continue: start new without asking.
      if (!(await hasClaudeSession(dir).catch(() => false))) return false;
      // The prompt line is hidden while a command runs; continue, the usual choice.
      if (!active.idle) return true;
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
      if (active.idle && !agent.isVisible) prompt.focus();
    },
    () => currentSettings.claudeArgs,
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
        if (active.idle) prompt.focus();
        break;
    }
  });

  const titleBar = new TitleBar("Agent Terminal");
  titleBar.addButton(
    "Usage",
    "Claude usage and limits (runs /usage)",
    GAUGE_ICON,
    () => {
      showUsage();
    },
  );
  /** Shows the current folder in the title bar. */
  const showCwd = (): void => {
    titleBar.setInfo(displayPath(active.cwd, home));
  };
  prompt.hide();
  const layout = createLayout(root);
  layout.attachBottom(agent.element);
  layout.attachSide(editor.element);
  layout.attachHeader(titleBar.element);
  layout.attachFooter(prompt.element);
  if (settingsReport) prompt.notify(settingsReport, "error");
  crashLogHasNews(localStorage)
    .then((news) => {
      if (news)
        prompt.notify(
          "Agent Terminal hit an error in an earlier session. ⌘K → Open crash log for details.",
          "error",
        );
    })
    .catch(logError);
  // The settings file may have been edited in another app or window.
  window.addEventListener("focus", reloadSettings);
  root.append(palette.element);

  // App shortcuts, caught before the terminals and editor see them: the rebindable ones
  // from the settings file (see shortcuts.ts), then Cmd +/−/0 for the text size. The
  // mode key is the prompt line's own.
  window.addEventListener(
    "keydown",
    (event) => {
      const action = actionFor(keys, event);
      if (action && action !== "switchMode") {
        // Not in the editor, where Cmd+D selects the next match.
        const split = action === "splitRight" || action === "splitDown";
        if (split && editor.element.contains(document.activeElement)) return;
        event.preventDefault();
        event.stopPropagation();
        runShortcut(action);
        return;
      }
      if (!event.metaKey || event.ctrlKey || event.altKey) return;
      const size = nextFontSize(fontSize(), event.key);
      if (size !== null) {
        event.preventDefault();
        setFontSize(size);
      }
    },
    { capture: true },
  );

  function runShortcut(action: Exclude<ShortcutAction, "switchMode">): void {
    switch (action) {
      case "toggleClaude":
        toggleAgent();
        break;
      case "commandPalette":
        if (palette.isOpen) palette.close();
        else openPalette();
        break;
      case "openSettings":
        openSettings();
        break;
      case "splitRight":
      case "splitDown":
        void splitPane(action === "splitDown" ? "down" : "right");
        break;
      default: {
        const pane = paneTo(active, PANE_DIRECTIONS[action]);
        if (pane) activate(pane);
      }
    }
  }

  /** Files open in the editor, marked in every pane's lists. */
  let openPaths: string[] = [];
  const setOpenPaths = (paths: string[]): void => {
    openPaths = paths;
    for (const pane of panes) pane.fileList.setOpenPaths(paths);
  };

  const paneEvents: ShellPaneEvents = {
    promptStart: (pane) => {
      setIdle(pane, true);
      // After a folder click or a plain `cd`, list the new folder once the prompt has drawn.
      if (pane.listAfterCd) {
        pane.listAfterCd = false;
        pane.whenQuiet(() => {
          void listFiles(pane, { targets: [] }, "ls");
        });
      }
    },
    commandStart: (pane) => {
      setIdle(pane, false);
    },
    commandDone: (pane, code) => {
      if (pane === active) prompt.setExitCode(code);
      // A failed `cd` (no such folder) leaves the error on screen instead of a list.
      if (code) pane.listAfterCd = false;
    },
    cwdChanged: (pane) => {
      if (pane === active) showCwd();
      saveLayout();
    },
    exit: (pane) => {
      // `exit` in one of several panes closes it; the last one stays to show the exit.
      if (panes.length > 1 && panes.includes(pane)) closePane(pane);
      else if (pane === active) prompt.hide();
    },
    focus: (pane) => {
      activate(pane);
    },
    key: (pane, event) => {
      // While idle, typing into the terminal area moves to the prompt line. Cmd
      // shortcuts (copy, select all) still reach the terminal.
      if (!pane.idle || event.type !== "keydown" || event.metaKey) return true;
      activate(pane);
      prompt.focus();
      if (event.key.length === 1 && !event.ctrlKey && !event.altKey) {
        // The browser would type this key again into the now-focused prompt ("ls" → "lls").
        event.preventDefault();
        prompt.insert(event.key);
      }
      return false;
    },
    contextMenu: (pane, event) => {
      // Right-click on a name in an `ls` or `diff` list: open-in-split (folders) and
      // copy-path menu. Elsewhere the usual menu shows.
      const entry = pane.fileList.hoveredEntry;
      if (!entry) return;
      event.preventDefault();
      showPathMenu(entry.path, pane.cwd, {
        onCopied: (text) => {
          prompt.notify(`Copied ${text}`);
        },
        onError: (err) => {
          prompt.notify(String(err), "error");
        },
        split: entry.folder
          ? (direction) => {
              void splitPane(direction, pane, entry.path);
            }
          : undefined,
      }).catch(logError);
    },
  };

  /** Every pane, in creation order; `active` is the one the prompt line types into. */
  const panes: ShellPane[] = [];
  let splits: SplitView | undefined;
  const savedLayout = layoutStore.load();
  /** True while the saved layout is being rebuilt, so the half-built one isn't saved. */
  let restoring = false;
  let active = await ShellPane.create(
    savedLayout?.columns[0]?.panes[0]?.cwd ?? launchDir,
    paneEvents,
    (element) => {
      splits = new SplitView(element, saveLayout);
      splits.setNewColumnWidth(currentSettings.columnWidth);
      layout.main.prepend(splits.element);
    },
    { greeting: welcome(version, new Date().getHours()) },
  );
  panes.push(active);
  active.element.classList.add("active");
  showCwd();
  if (savedLayout) await restoreLayout(savedLayout);
  await onClosePane(() => {
    if (panes.length > 1) closePane(active);
    else closeWindow().catch(logError);
  });

  function setIdle(pane: ShellPane, value: boolean): void {
    pane.setIdle(value);
    if (pane === active) syncPrompt();
  }

  /** Shows the prompt line when the active pane is at its prompt, else gives it the keys. */
  function syncPrompt(): void {
    if (active.idle) {
      prompt.show();
      prompt.focus();
    } else {
      prompt.hide();
      active.term.focus();
    }
  }

  /** Makes `pane` the one the prompt line, title bar and shortcuts act on. */
  function activate(pane: ShellPane): void {
    // Even the active pane: a click on one partly off-screen slides it into view.
    splits?.reveal(pane.element);
    if (pane === active) return;
    active.element.classList.remove("active");
    active = pane;
    pane.element.classList.add("active");
    showCwd();
    prompt.setExitCode(pane.exitCode);
    syncPrompt();
    saveLayout();
  }

  /** Starts a shell in `cwd` in a new pane beside or below `from`. */
  async function addPane(
    cwd: string,
    from: ShellPane,
    direction: SplitDirection,
    list = false,
  ): Promise<ShellPane> {
    const pane = await ShellPane.create(
      cwd,
      paneEvents,
      (element) => {
        splits?.split(from.element, element, direction);
      },
      { list },
    );
    panes.push(pane);
    splits?.element.classList.add("multi");
    pane.fileList.setOpenPaths(openPaths);
    return pane;
  }

  /**
   * Opens a pane beside or below `from`, in its folder; or in `folder`, which the new
   * pane then lists (right-click on a folder in a list).
   */
  async function splitPane(
    direction: SplitDirection,
    from = active,
    folder?: string,
  ): Promise<void> {
    try {
      activate(
        await addPane(
          folder ?? from.cwd,
          from,
          direction,
          folder !== undefined,
        ),
      );
    } catch (err) {
      prompt.notify(`Could not open a pane: ${String(err)}`, "error");
    }
  }

  /**
   * Rebuilds the last window's panes around the first one: each column's top pane to
   * the right of the previous column, the rest below it, then their sizes.
   */
  async function restoreLayout(saved: SavedLayout): Promise<void> {
    restoring = true;
    try {
      let left = active;
      for (const [index, column] of saved.columns.entries()) {
        let above = left;
        for (const [row, { cwd }] of column.panes.entries()) {
          if (index === 0 && row === 0) continue;
          above = await addPane(
            cwd,
            row === 0 ? left : above,
            row === 0 ? "right" : "down",
          );
          if (row === 0) left = above;
        }
      }
      splits?.resize(saved.columns);
    } catch (err) {
      prompt.notify(`Could not reopen every pane: ${String(err)}`, "error");
    } finally {
      restoring = false;
    }
    // Panes were made column by column, top to bottom: the saved order.
    activate(panes[saved.active] ?? active);
  }

  /** Saves the panes' columns, sizes, folders and the active pane for the next window. */
  function saveLayout(): void {
    if (restoring || !splits) return;
    const shape = splits.shape();
    const cwdOf = new Map(panes.map((pane) => [pane.element, pane.cwd]));
    const order = shape.flatMap((column) =>
      column.panes.map(({ pane }) => pane),
    );
    layoutStore.save({
      columns: shape.map((column) => ({
        grow: column.grow,
        width: column.width,
        panes: column.panes.map(({ pane, grow }) => ({
          cwd: cwdOf.get(pane) ?? launchDir,
          grow,
        })),
      })),
      active: Math.max(order.indexOf(active.element), 0),
    });
  }

  /** ⌘W or `exit`: stops the pane's shell and gives its space to a neighbour. */
  function closePane(pane: ShellPane): void {
    const index = panes.indexOf(pane);
    if (index < 0 || panes.length < 2) return;
    // The pane that takes its place: the one beside it on screen, if any.
    const next =
      (["left", "up", "right", "down"] as const)
        .map((direction) => paneTo(pane, direction))
        .find((found) => found !== null) ?? panes[index === 0 ? 1 : index - 1];
    splits?.remove(pane.element);
    pane.dispose();
    panes.splice(index, 1);
    if (panes.length === 1) splits?.element.classList.remove("multi");
    if (pane === active && next) {
      active = next;
      splits?.reveal(next.element);
      next.element.classList.add("active");
      showCwd();
      prompt.setExitCode(next.exitCode);
      syncPrompt();
    }
    saveLayout();
  }

  /** The pane next to `from` on screen in `direction`, if any. */
  function paneTo(from: ShellPane, direction: Direction): ShellPane | null {
    const boxes = panes.map((pane) => pane.element.getBoundingClientRect());
    const index = neighbor(boxes, panes.indexOf(from), direction);
    return index === null ? null : (panes[index] ?? null);
  }

  function submit(line: string, mode: Mode): void {
    const target = route(line, { mode, isShellCommand });
    const pane = active;
    if (!target) {
      pane.send("\r");
      return;
    }
    switch (target.kind) {
      case "shell":
        pane.listAfterCd = isPlainCd(target.text);
        pane.send(`${target.text}\r`);
        break;
      case "builtin":
        runBuiltin(target.text, {
          clearScreen: () => {
            pane.term.clear();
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
            void listFiles(pane, request, command);
          },
          listChanges: () => {
            void listChanges(pane);
          },
          restartAgent: () => {
            setAgentStatus("off");
            agent.restart().catch(logError);
          },
          runShell: (text) => {
            pane.send(`${text}\r`);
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
            if (active.idle) prompt.focus();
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
        if (active.idle) prompt.focus();
        return;
      }
      prompt.notify(`Could not start Claude: ${String(err)}`, "error");
    });
  }

  /** Runs Claude Code's `/usage` in the Claude pane (starting it if needed) and gives it the keys. */
  function showUsage(): void {
    agent
      .ask("/usage")
      .then(() => {
        agent.focus();
      })
      .catch((err: unknown) => {
        if (err instanceof StartCancelled) {
          if (active.idle) prompt.focus();
          return;
        }
        prompt.notify(`Could not reach Claude: ${String(err)}`, "error");
      });
  }

  /** ⌘K → Open crash log: the local log of crashes and uncaught errors, read-only. */
  function openCrashLog(): void {
    crashLogInfo()
      .then((info) => openFile({ path: info.path, force: true }))
      .catch((err: unknown) => {
        prompt.notify(`Crash log: ${String(err)}`, "error");
      });
  }

  /** Lists files in `pane` on a cleared screen, so only the newest list is ever shown. */
  async function listFiles(
    pane: ShellPane,
    request: LsRequest,
    command: string,
  ): Promise<void> {
    try {
      const listings = await listDir(pane.cwd, request.targets);
      // A command may have started meanwhile; never write into its output.
      if (!pane.idle) return;
      pane.term.clear();
      const [only] = listings;
      if (
        pane === active &&
        listings.length === 1 &&
        only?.target === "." &&
        !only.error
      )
        titleBar.setInfo(
          displayPath(pane.cwd, home),
          countEntries(only.entries),
        );
      pane.fileList.showListings(command, listings, (entry) => {
        openEntry(pane, entry);
      });
    } catch (err) {
      prompt.notify(`ls: ${String(err)}`, "error");
    }
  }

  /** A click in `pane`'s list: folders are entered (and listed), files open in the editor. */
  function openEntry(pane: ShellPane, entry: DirEntry): void {
    activate(pane);
    if (!pane.idle) {
      prompt.notify("A command is running. Try again when it finishes.");
      return;
    }
    if (entry.kind === "dir") {
      // The full path, so the click lands exactly there even if our idea of the
      // current folder were out of date.
      pane.listAfterCd = true;
      pane.send(`cd -- ${shellQuote(entry.path)}\r`);
    } else if (entry.kind === "other") {
      prompt.notify(
        `${entry.name} isn't a file or folder the editor can open.`,
      );
    } else {
      void openFile({ path: entry.path, force: true, editable: true });
    }
  }

  /** ⌘K: actions and recent files at once; the project's files once git has listed them. */
  function openPalette(): void {
    const hint = (name: ShortcutAction) => formatShortcut(keys[name]);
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
      action("Toggle Claude pane", toggleAgent, hint("toggleClaude")),
      action(
        "Split pane right",
        () => {
          void splitPane("right");
        },
        hint("splitRight"),
      ),
      action(
        "Split pane down",
        () => {
          void splitPane("down");
        },
        hint("splitDown"),
      ),
      ...(panes.length > 1
        ? [
            action(
              "Close pane",
              () => {
                closePane(active);
              },
              "⌘W",
            ),
          ]
        : []),
      builtin("New Claude session", "clear-agent", "clear-agent"),
      action("Show Claude usage", showUsage, "/usage"),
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
          mode === "auto" ? hint("switchMode") : undefined,
        ),
      ),
      action("Open settings", openSettings, hint("openSettings")),
      action("Open crash log", openCrashLog),
      fontStep("Bigger text", "=", "⌘+"),
      fontStep("Smaller text", "-", "⌘−"),
      fontStep("Reset text size", "0", "⌘0"),
    ]);
    const known = new Set(recentFiles.list);
    const folder = active.cwd;
    projectFiles(folder)
      .then((files) => {
        // The folder may have changed, or the palette closed, meanwhile.
        if (folder !== active.cwd) return;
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
    const relative = relativePath(active.cwd, path);
    return relative.startsWith("..") ? displayPath(path, home) : relative;
  }

  async function openFile({
    path,
    line,
    force,
    editable,
  }: ViewRequest): Promise<void> {
    try {
      const cwd = active.cwd;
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
      if (!file.image) showBranches(file.path);
      setOpenPaths([file.path, resolvePath(cwd, path)]);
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
    currentSettings = settings;
    keys = keymap(settings.keybindings);
    splits?.setNewColumnWidth(settings.columnWidth);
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

  /** Colours the open file's lines by the GitButler branch that changed them. */
  function showBranches(path: string): void {
    gitBranchLines(path)
      .then((branches) => {
        editor.setBranches(path, branches);
      })
      .catch(logError);
  }

  /** Reloads the open file after it, or its git state, changed on disk. */
  async function refreshFile(path: string): Promise<void> {
    try {
      // The file was already allowed when opened, so skip the project-folder check.
      const [file, markers] = await Promise.all([
        readFile(active.cwd, path, true),
        gitMarkers(path),
      ]);
      if (path === editor.path) {
        editor.refresh(file, markers);
        if (!file.image) showBranches(path);
      }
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
      current = await readFile(active.cwd, request.filePath, true);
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
      const file = await readFile(active.cwd, path, true);
      const markers = await gitMarkers(file.path);
      if (step === previewStep) {
        await editor.open(file, markers);
        showBranches(file.path);
      }
    } catch {
      if (step === previewStep) editor.close();
    }
  }

  /**
   * `diff` with no arguments: clears the screen and lists uncommitted files in the
   * terminal. The list stays, so you can click through the changes one by one.
   */
  /**
   * `diff`: the uncommitted files, click one to open it. A new folder shows as one entry;
   * clicking it lists the files inside (`folder`, relative to the repository root).
   */
  async function listChanges(pane: ShellPane, folder?: string): Promise<void> {
    try {
      const files = await gitChangedFiles(pane.cwd, folder);
      if (files.length === 0) {
        prompt.notify(
          folder ? `No files in ${folder}.` : "No uncommitted changes.",
        );
        return;
      }
      // A command may have started meanwhile; never write into its output.
      if (!pane.idle) return;
      pane.term.clear();
      pane.fileList.showChanges(
        "diff",
        files,
        (file) => {
          activate(pane);
          if (isChangedFolder(file)) void listChanges(pane, file.display);
          else void openFile({ path: file.path, force: true });
        },
        folder,
      );
    } catch (err) {
      // Usually "not inside a git repository": a hint, not a failure.
      prompt.notify(String(err));
    }
  }

  active.term.focus();
}
