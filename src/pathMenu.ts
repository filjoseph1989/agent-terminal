// The right-click menu for a name in the terminal's `ls` and `diff` lists: for a folder,
// opening it in a new split pane; then the copy-path items and the usual Copy. A native
// menu, so it looks like the system one.
import { Menu, type MenuItemOptions } from "@tauri-apps/api/menu";

import { copyText } from "./ipc";
import { relativePath } from "./paths";
import type { SplitDirection } from "./splitView";

export interface PathMenuActions {
  onCopied: (text: string) => void;
  onError: (err: unknown) => void;
  /** Opens the folder in a new pane beside or below; leave out for files. */
  split?: (direction: SplitDirection) => void;
}

/** Shows the menu for `path` at the mouse; relative paths are from the folder `cwd`. */
export async function showPathMenu(
  path: string,
  cwd: string,
  { onCopied, onError, split }: PathMenuActions,
): Promise<void> {
  const copy = (text: string): void => {
    copyText(text).then(() => {
      onCopied(text);
    }, onError);
  };
  const splitItems: (MenuItemOptions | { item: "Separator" })[] = split
    ? [
        { text: "Open in Split Right", action: () => split("right") },
        { text: "Open in Split Down", action: () => split("down") },
        { item: "Separator" },
      ]
    : [];
  const menu = await Menu.new({
    items: [
      ...splitItems,
      { text: "Copy Full Path", action: () => copy(path) },
      {
        text: "Copy Relative Path",
        action: () => copy(relativePath(cwd, path)),
      },
      { item: "Separator" },
      { item: "Copy" },
    ],
  });
  await menu.popup();
}
