// The right-click menu for a name in the terminal's `ls` and `diff` lists: the copy-path
// items first, then the usual Copy. A native menu, so it looks like the system one.
import { Menu } from "@tauri-apps/api/menu";

import { copyText } from "./ipc";
import { relativePath } from "./paths";

/** Shows the menu for `path` at the mouse; relative paths are from the folder `cwd`. */
export async function showPathMenu(
  path: string,
  cwd: string,
  onCopied: (text: string) => void,
  onError: (err: unknown) => void,
): Promise<void> {
  const copy = (text: string): void => {
    copyText(text).then(() => {
      onCopied(text);
    }, onError);
  };
  const menu = await Menu.new({
    items: [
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
