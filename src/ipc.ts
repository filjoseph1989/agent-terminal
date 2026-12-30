// Typed wrappers around the Rust commands and events. Keep in sync with `src-tauri/src/ipc.rs`.
import { Channel, invoke } from "@tauri-apps/api/core";
import type { UnlistenFn } from "@tauri-apps/api/event";
import { getCurrentWebviewWindow } from "@tauri-apps/api/webviewWindow";

export type PtyId = number;

export interface PtyExit {
  id: PtyId;
  /** `null` when the exit status couldn't be read. */
  code: number | null;
}

const PTY_EXIT_EVENT = "pty-exit";
const FILE_CHANGED_EVENT = "file-changed";
const AGENT_HOOK_EVENT = "agent-hook";
const SAVE_BEFORE_CLOSE_EVENT = "save-before-close";
const CLOSE_PANE_EVENT = "close-pane";

export interface AppInfo {
  launchDir: string;
  home: string;
}

export function appInfo(): Promise<AppInfo> {
  return invoke<AppInfo>("app_info");
}

/** File path completions for `partial`, each a full replacement for it. */
export function completePath(cwd: string, partial: string): Promise<string[]> {
  return invoke<string[]>("complete_path", { cwd, partial });
}

export interface FileContents {
  /** Absolute path, symlinks resolved. */
  path: string;
  /** Path for display, with home shortened to `~`. */
  display: string;
  text: string;
  /** True when the file is too big for syntax highlighting. */
  plain: boolean;
  /** An image: the panel shows the file itself, and `text` is empty. */
  image: boolean;
}

export interface FileError {
  kind:
    | "notFound"
    | "notAFile"
    | "outsideProject"
    | "tooLarge"
    | "binary"
    | "conflict"
    | "io";
  message: string;
}

export function isFileError(value: unknown): value is FileError {
  return (
    typeof value === "object" &&
    value !== null &&
    "kind" in value &&
    "message" in value
  );
}

/** Reads a text file, or marks an image. `path` is relative to `cwd`. Rejects with a {@link FileError}. */
export function readFile(
  cwd: string,
  path: string,
  allowOutside: boolean,
): Promise<FileContents> {
  return invoke<FileContents>("read_file", { cwd, path, allowOutside });
}

/**
 * Saves `text` to `path`, an absolute path from {@link readFile}. With `base`, rejects
 * with a `conflict` {@link FileError} if the file no longer holds exactly `base`.
 */
export function writeFile(
  path: string,
  text: string,
  base: string | null,
): Promise<void> {
  return invoke("write_file", { path, text, base });
}

/** File extensions for the image types a paste may save. */
const IMAGE_EXTENSIONS: Readonly<Record<string, string>> = {
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/gif": "gif",
  "image/webp": "webp",
};

/**
 * Saves a pasted `image` next to `doc` (an absolute path) as `image.png`, `image-1.png`,
 * … and resolves to the chosen file name. Rejects with a {@link FileError}.
 */
export async function saveImage(doc: string, image: Blob): Promise<string> {
  const ext = IMAGE_EXTENSIONS[image.type];
  if (!ext) throw new Error(`can't paste ${image.type || "this"} images`);
  const bytes = new Uint8Array(await image.arrayBuffer());
  return invoke<string>("save_image", bytes, {
    headers: { "x-doc": encodeURIComponent(doc), "x-ext": ext },
  });
}

export interface DirEntry {
  name: string;
  /** Absolute path through the folder as typed (symlinks kept). */
  path: string;
  /** What the entry is after following a symlink: decides what a click does. */
  kind: "dir" | "file" | "executable" | "other";
  symlink: boolean;
}

export interface Listing {
  /** What was typed for this target. */
  target: string;
  entries: DirEntry[];
  /** Entries left out of a huge folder. */
  omitted: number;
  /** Why the target couldn't be listed, ready to show. */
  error: string | null;
}

/** Lists each target (relative to `cwd`; the current folder when empty). */
export function listDir(cwd: string, targets: string[]): Promise<Listing[]> {
  return invoke<Listing[]>("list_dir", { cwd, targets });
}

/** 1-based line numbers of uncommitted changes, compared with `HEAD`. */
export interface ChangeMarkers {
  added: number[];
  modified: number[];
  /** Lines followed by deleted lines; `0` means before the first line. */
  deletedAfter: number[];
}

/** The lines (1-based) one applied GitButler branch changed in a file. */
export interface BranchLines {
  branch: string;
  lines: number[];
}

/**
 * Lines of a file each applied GitButler branch changed, in `but status` order, or
 * `null` outside a GitButler project.
 */
export function gitBranchLines(path: string): Promise<BranchLines[] | null> {
  return invoke<BranchLines[] | null>("git_branch_lines", { path });
}

/** Change markers for a file, or `null` when it isn't in a git repository. */
export function gitMarkers(path: string): Promise<ChangeMarkers | null> {
  return invoke<ChangeMarkers | null>("git_markers", { path });
}

export interface ChangedFile {
  path: string;
  /** Path relative to the repo root. */
  display: string;
  /** Two-letter `git status --porcelain` code. */
  status: string;
}

/** A new folder in the changes, which `git status` lists as one entry. */
export function isChangedFolder(file: ChangedFile): boolean {
  return file.display.endsWith("/");
}

/**
 * Uncommitted files in the repository containing `cwd`; with `folder` (a
 * {@link ChangedFile.display} ending in `/`), every file inside it. Rejects with a message.
 */
export function gitChangedFiles(
  cwd: string,
  folder?: string,
): Promise<ChangedFile[]> {
  return invoke<ChangedFile[]>("git_changed_files", {
    cwd,
    folder: folder ?? null,
  });
}

export interface CrashLogInfo {
  path: string;
  /** Bytes in the log; it only grows (until rotated), so a bigger size means new entries. */
  size: number;
}

/** The local crash log (created empty if missing), for opening it and spotting new entries. */
export function crashLogInfo(): Promise<CrashLogInfo> {
  return invoke<CrashLogInfo>("crash_log_info");
}

/** Appends an uncaught page error to the crash log. */
export function logPageError(message: string): Promise<void> {
  return invoke("log_page_error", { message });
}

/** The settings file's path, created with `defaults` if it doesn't exist yet. */
export function ensureSettings(defaults: string): Promise<string> {
  return invoke<string>("ensure_settings", { defaults });
}

/** Matches the window's own background to the page's theme. */
export function setWindowTheme(light: boolean): Promise<void> {
  return invoke("set_window_theme", { light });
}

/** Files under `cwd` (relative paths) for the ⌘K palette; empty outside a git repo. */
export function projectFiles(cwd: string): Promise<string[]> {
  return invoke<string[]>("project_files", { cwd });
}

/** Watches `path` (and its git state) for this window, replacing any earlier watch. */
export function watchFile(path: string): Promise<void> {
  return invoke("watch_file", { path });
}

export function unwatchFile(): Promise<void> {
  return invoke("unwatch_file");
}

/**
 * Called when the window is about to close (close button, ⌘W, ⌘Q). The handler must
 * answer with `closeReady`; until then the window stays open.
 */
export function onSaveBeforeClose(handler: () => void): Promise<UnlistenFn> {
  return getCurrentWebviewWindow().listen(SAVE_BEFORE_CLOSE_EVENT, handler);
}

/** ⌘W: the page closes its active pane, or calls {@link closeWindow} for the last one. */
export function onClosePane(handler: () => void): Promise<UnlistenFn> {
  return getCurrentWebviewWindow().listen(CLOSE_PANE_EVENT, handler);
}

/** Closes this window like its close button (unsaved edits are saved first). */
export function closeWindow(): Promise<void> {
  return invoke("close_window");
}

/** Answers `onSaveBeforeClose`: close the window, or `keep` it open. */
export function closeReady(keep: boolean): Promise<void> {
  return invoke("close_ready", { keep });
}

/** Called when the watched file or its git state changes. */
export function onFileChanged(
  handler: (path: string) => void,
): Promise<UnlistenFn> {
  return getCurrentWebviewWindow().listen<{ path: string }>(
    FILE_CHANGED_EVENT,
    (event) => {
      handler(event.payload.path);
    },
  );
}

/**
 * Starts the user's login shell in `cwd` (the window's folder when omitted or gone).
 * Output arrives as raw bytes on `onData`.
 */
export function ptySpawn(
  cols: number,
  rows: number,
  onData: (data: Uint8Array) => void,
  cwd?: string,
): Promise<PtyId> {
  const channel = new Channel<ArrayBuffer>((buffer) => {
    onData(new Uint8Array(buffer));
  });
  return invoke<PtyId>("pty_spawn", {
    cols,
    rows,
    cwd: cwd ?? null,
    onData: channel,
  });
}

/** Whether Claude Code has an earlier session in the folder `cwd` to continue. */
export function hasClaudeSession(cwd: string): Promise<boolean> {
  return invoke<boolean>("has_claude_session", { cwd });
}

/** How to start `claude`: in which folder, whether to continue its last session, and extra flags. */
export interface AgentStart {
  cwd: string;
  resume: boolean;
  args: readonly string[];
}

/** Starts `claude` in the agent pane. Output arrives as raw bytes on `onData`. */
export function agentSpawn(
  start: AgentStart,
  cols: number,
  rows: number,
  onData: (data: Uint8Array) => void,
): Promise<PtyId> {
  const channel = new Channel<ArrayBuffer>((buffer) => {
    onData(new Uint8Array(buffer));
  });
  return invoke<PtyId>("agent_spawn", { start, cols, rows, onData: channel });
}

/** Puts `text` on the clipboard. */
export function copyText(text: string): Promise<void> {
  return invoke("copy_text", { text });
}

export function ptyKill(id: PtyId): Promise<void> {
  return invoke("pty_kill", { id });
}

export interface AgentHook {
  ptyId: PtyId;
  /** The hook input exactly as Claude Code sent it. */
  event: unknown;
}

/** Called when `claude` in one of this window's PTYs runs a hook. */
export function onAgentHook(
  handler: (hook: AgentHook) => void,
): Promise<UnlistenFn> {
  return getCurrentWebviewWindow().listen<AgentHook>(
    AGENT_HOOK_EVENT,
    (event) => {
      handler(event.payload);
    },
  );
}

export function ptyWrite(id: PtyId, data: string): Promise<void> {
  return invoke("pty_write", { id, data });
}

export function ptyResize(
  id: PtyId,
  cols: number,
  rows: number,
): Promise<void> {
  return invoke("pty_resize", { id, cols, rows });
}

/** Listens for PTY exits in this window only. */
export function onPtyExit(
  handler: (exit: PtyExit) => void,
): Promise<UnlistenFn> {
  return getCurrentWebviewWindow().listen<PtyExit>(PTY_EXIT_EVENT, (event) => {
    handler(event.payload);
  });
}
