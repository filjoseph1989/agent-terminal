// @vitest-environment happy-dom
import type { ILink, ILinkProvider, Terminal } from "@xterm/xterm";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { FileList } from "./fileList";
import type { DirEntry } from "./ipc";

/** Just enough of a terminal for the list: writes land at once, one marker per line. */
function fakeTerminal() {
  let provider: ILinkProvider | undefined;
  const written: string[] = [];
  let line = 0;
  const term = {
    write: (text: string, done?: () => void) => {
      written.push(text);
      done?.();
      if (text.endsWith("\r\n")) line += 1;
    },
    registerMarker: () => ({ line, isDisposed: false, onDispose: () => {} }),
    registerDecoration: () => undefined,
    registerLinkProvider: (p: ILinkProvider) => {
      provider = p;
      return { dispose: () => {} };
    },
  };
  /** The link on 1-based terminal row `y`, as xterm would ask for it. */
  const linkAt = (y: number): Promise<ILink | undefined> =>
    new Promise((resolve) => {
      provider?.provideLinks(y, (links) => resolve(links?.[0]));
    });
  return { term: term as unknown as Terminal, written, linkAt };
}

const folder: DirEntry = {
  name: "src",
  path: "/p/src",
  kind: "dir",
  symlink: false,
};

const file: DirEntry = {
  name: "a.ts",
  path: "/p/a.ts",
  kind: "file",
  symlink: false,
};

function click(init: MouseEventInit): MouseEvent {
  return new MouseEvent("mouseup", init);
}

describe("FileList", () => {
  let fake: ReturnType<typeof fakeTerminal>;
  let list: FileList;
  const onOpen = vi.fn();

  beforeEach(() => {
    onOpen.mockClear();
    fake = fakeTerminal();
    list = new FileList(fake.term);
    list.showListings(
      "ls",
      [{ target: ".", entries: [folder, file], omitted: 0, error: null }],
      onOpen,
    );
  });

  it("starts with the command after a chevron and ends without one", () => {
    expect(fake.written[0]).toContain("❯");
    expect(fake.written[0]).toContain("ls");
    expect(fake.written.at(-1)).toBe("\r\n");
    expect(fake.written.join("").trimEnd().endsWith("❯")).toBe(false);
  });

  it("opens an entry on a plain click", async () => {
    const link = await fake.linkAt(2);
    link?.activate(click({ button: 0 }), link.text);
    expect(onOpen).toHaveBeenCalledWith(folder);
  });

  it("doesn't open an entry on the right-click that shows its menu", async () => {
    const link = await fake.linkAt(2);
    link?.activate(click({ button: 2 }), link.text);
    link?.activate(click({ button: 0, ctrlKey: true }), link.text);
    expect(onOpen).not.toHaveBeenCalled();
  });

  it("tells folders from files for the right-click menu", async () => {
    const folderLink = await fake.linkAt(2);
    folderLink?.hover?.(click({}), folderLink.text);
    expect(list.hoveredEntry).toEqual({ path: "/p/src", folder: true });
    folderLink?.leave?.(click({}), folderLink.text);
    expect(list.hoveredEntry).toBeNull();

    const fileLink = await fake.linkAt(3);
    fileLink?.hover?.(click({}), fileLink.text);
    expect(list.hoveredEntry).toEqual({ path: "/p/a.ts", folder: false });
  });

  describe("diff", () => {
    const changes = [
      { path: "/r/a.ts", display: "a.ts", status: " M" },
      { path: "/r/src/new/", display: "src/new/", status: "??" },
    ];

    beforeEach(() => {
      onOpen.mockClear();
      fake = fakeTerminal();
      list = new FileList(fake.term);
    });

    it("says a new folder can be clicked to see its files", async () => {
      list.showChanges("diff", changes, onOpen);
      expect(fake.written[1]).toContain("or a folder to see its files");
      const folderRow = await fake.linkAt(4);
      folderRow?.hover?.(click({}), folderRow.text);
      expect(list.hoveredEntry).toEqual({ path: "/r/src/new/", folder: true });
      folderRow?.activate(click({ button: 0 }), folderRow.text);
      expect(onOpen).toHaveBeenCalledWith(changes[1]);
    });

    it("names the folder when listing the files inside it", () => {
      list.showChanges(
        "diff",
        [{ path: "/r/src/new/x.ts", display: "src/new/x.ts", status: "??" }],
        onOpen,
        "src/new/",
      );
      expect(fake.written[1]).toContain("1 changed file in src/new/");
      expect(fake.written[1]).not.toContain("folder");
    });
  });
});
