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
