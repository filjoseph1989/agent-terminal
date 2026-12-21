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
}

export interface ReadError {
  kind:
    "notFound" | "notAFile" | "outsideProject" | "tooLarge" | "binary" | "io";
  message: string;
}

export function isReadError(value: unknown): value is ReadError {
  return (
    typeof value === "object" &&
    value !== null &&
    "kind" in value &&
    "message" in value
  );
}

/** Reads a text file. `path` is relative to `cwd`. Rejects with a {@link ReadError}. */
export function readFile(
  cwd: string,
  path: string,
  allowOutside: boolean,
): Promise<FileContents> {
  return invoke<FileContents>("read_file", { cwd, path, allowOutside });
}

/** Starts the user's login shell. Output arrives as raw bytes on `onData`. */
export function ptySpawn(
  cols: number,
  rows: number,
  onData: (data: Uint8Array) => void,
): Promise<PtyId> {
  const channel = new Channel<ArrayBuffer>((buffer) => {
    onData(new Uint8Array(buffer));
  });
  return invoke<PtyId>("pty_spawn", { cols, rows, onData: channel });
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
