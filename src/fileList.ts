// Draws the app's clickable lists into the terminal: `ls` (an icon and name per line) and
// `diff` (changed files with their git status).
import type { IDecoration, IMarker, Terminal } from "@xterm/xterm";

import { appearance, onAppearance } from "./appearance";

import { iconUrl } from "./fileIcons";
import {
  isChangedFolder,
  type ChangedFile,
  type DirEntry,
  type Listing,
} from "./ipc";
import { cellWidth, isHidden, label, safeName, sortEntries } from "./listing";
import { OPEN_FILE_COLORS } from "./terminalThemes";

const RESET = "\x1b[0m";
const DIM = "\x1b[2m";
const RED = "\x1b[31m";
const GREEN = "\x1b[32m";
const YELLOW = "\x1b[33m";
const CYAN = "\x1b[36m";
const BOLD_BLUE = "\x1b[1;34m";
/**
 * The `❯` integration.zsh gives a command once it runs (`%F{8}❯%f `). The waiting prompt
 * is empty, so a list starts with this before its command and ends at column 0, where
 * the shell's line editor still has its cursor.
 */
const PROMPT = "\x1b[90m❯\x1b[39m ";

const INDENT = "  ";
/** Cells the icon takes; left blank in the text and covered by the icon image. */
const ICON_CELLS = 2;

/** Colour for a name: folders bold blue, like `ls -G`; hidden entries dimmed. */
function nameColor(entry: DirEntry): string {
  if (entry.name === ".." || isHidden(entry)) return DIM;
  if (entry.kind === "dir") return BOLD_BLUE;
  if (entry.symlink) return CYAN;
  if (entry.kind === "executable") return GREEN;
  if (entry.kind === "other") return YELLOW;
  return "";
}

/** True when git reports the file as deleted, so there is nothing to open. */
function isDeleted(file: ChangedFile): boolean {
  return file.status.includes("D");
}

/** Colour for a two-letter `git status` code, like `git status` uses. */
function statusColor(status: string): string {
  if (status === "??" || status.includes("A")) return GREEN;
  if (status.includes("D")) return RED;
  if (status.includes("R") || status.includes("C")) return CYAN;
  return YELLOW;
}

interface ClickableRow {
  /** Follows the row as the terminal scrolls; disposed when it leaves the scrollback. */
  marker: IMarker;
  /** 0-based column where the clickable text starts, and its width in cells. */
  start: number;
  width: number;
  /** Shown by the terminal while hovering; the entry's full path. */
  title: string;
  /** A folder, which can be opened in a new pane. */
  folder: boolean;
  activate: () => void;
}

/** The list entry under the mouse. */
export interface HoveredEntry {
  path: string;
  folder: boolean;
}

export class FileList {
  private rows: ClickableRow[] = [];
  /** The row under the mouse, for the right-click menu. */
  private hovered: ClickableRow | null = null;
  /** Paths of the file open in the editor (as clicked, and symlinks resolved). */
  private openPaths: ReadonlySet<string> = new Set();
  private openMarks: IDecoration[] = [];
  private readonly stopAppearance: () => void;

  constructor(private readonly term: Terminal) {
    this.stopAppearance = onAppearance(() => {
      this.markOpen();
      // Redraws the rows, so the icons pick up the new theme's colours.
      term.refresh(0, term.rows - 1);
    });
    term.registerLinkProvider({
      provideLinks: (y, callback) => {
        const row = this.rows.find(
          (r) => !r.marker.isDisposed && r.marker.line === y - 1,
        );
        if (!row) {
          callback(undefined);
          return;
        }
        callback([
          {
            range: {
              start: { x: row.start + 1, y },
              end: { x: row.start + row.width, y },
            },
            text: row.title,
            decorations: { pointerCursor: true, underline: true },
            hover: () => {
              this.hovered = row;
            },
            leave: () => {
              if (this.hovered === row) this.hovered = null;
            },
            // The terminal may keep a link from a list that was since cleared; ignore it.
            // It also activates links on any button's release, so a right-click (or
            // ⌃-click) for the menu would open the entry too; only a plain click counts.
            activate: (event) => {
              if (event.button !== 0 || event.ctrlKey) return;
              if (!row.marker.isDisposed) row.activate();
            },
          },
        ]);
      },
    });
  }

  /**
   * Marks the rows of the file open in the editor, given by its paths (list rows keep
   * symlinked folder names, the editor resolves them); none when empty.
   */
  setOpenPaths(paths: readonly string[]): void {
    this.openPaths = new Set(paths);
    this.markOpen();
  }

  /** Stops following theme changes; call before disposing the terminal. */
  dispose(): void {
    this.stopAppearance();
  }

  /** The list entry under the mouse, if any. */
  get hoveredEntry(): HoveredEntry | null {
    const row = this.hovered;
    return row && !row.marker.isDisposed
      ? { path: row.title, folder: row.folder }
      : null;
  }

  /**
   * Writes `command` and its listings at the shell's empty prompt, ending on a fresh
   * line at column 0. The shell's cursor column is unchanged, so its line editor keeps
   * working.
   * Like `ls`, several listings are each labelled with their target.
   */
  showListings(
    command: string,
    listings: readonly Listing[],
    onOpen: (entry: DirEntry) => void,
  ): void {
    this.begin(command);
    const labelled = listings.length > 1;
    listings.forEach((listing, index) => {
      if (labelled) {
        if (index > 0) this.line("");
        this.line(`${DIM}${safeName(listing.target)}:${RESET}`);
      }
      if (listing.error) {
        this.line(`${RED}ls: ${safeName(listing.error)}${RESET}`);
        return;
      }
      for (const entry of sortEntries(listing.entries)) {
        const name = label(entry);
        const dim = entry.name === ".." || isHidden(entry);
        this.clickable(
          `${INDENT}${" ".repeat(ICON_CELLS)} ${nameColor(entry)}${name}${RESET}`,
          {
            start: INDENT.length,
            width: ICON_CELLS + 1 + cellWidth(name),
            title: entry.path,
            folder: entry.kind === "dir",
            activate: () => {
              onOpen(entry);
            },
          },
          (marker) => {
            this.drawIcon(marker, entry, dim);
          },
        );
      }
      if (listing.omitted > 0) {
        this.line(`${INDENT}${DIM}… ${listing.omitted} more not shown${RESET}`);
      }
    });
  }

  /**
   * Like {@link showListings}, for uncommitted files: status code, then a clickable path.
   * New folders (`git status` shows them as one entry) are blue, like in `ls`; `folder`
   * says the list is the files inside one of them.
   */
  showChanges(
    command: string,
    files: readonly ChangedFile[],
    onOpen: (file: ChangedFile) => void,
    folder?: string,
  ): void {
    this.begin(command);
    const count = `${files.length} changed file${files.length === 1 ? "" : "s"}`;
    const scope = folder ? ` in ${safeName(folder)}` : "";
    const hint = files.some(isChangedFolder)
      ? "click one to open it, or a folder to see its files"
      : "click one to open it";
    this.line(`${DIM}${count}${scope}, ${hint}:${RESET}`);
    for (const file of files) {
      const status = `${statusColor(file.status)}${file.status.padEnd(2)}${RESET} `;
      const name = safeName(file.display);
      if (isDeleted(file)) {
        this.line(`${status}${DIM}${name} (deleted)${RESET}`);
        continue;
      }
      const isFolder = isChangedFolder(file);
      const color = isFolder ? BOLD_BLUE : "";
      this.clickable(`${status}${color}${name}${RESET}`, {
        start: 3,
        width: cellWidth(name),
        title: file.path,
        folder: isFolder,
        activate: () => {
          onOpen(file);
        },
      });
    }
  }

  private begin(command: string): void {
    this.rows = this.rows.filter((row) => !row.marker.isDisposed);
    this.line(`${PROMPT}${safeName(command)}`);
  }

  private line(text: string): void {
    this.term.write(`${text}\r\n`);
  }

  /** Writes a clickable row; `decorate` can add overlays pinned to the row's marker. */
  private clickable(
    text: string,
    row: Omit<ClickableRow, "marker">,
    decorate?: (marker: IMarker) => void,
  ): void {
    // The marker goes on the row once it's written, before the line break moves the cursor.
    this.term.write(text, () => {
      const marker = this.term.registerMarker(0);
      const added = { ...row, marker };
      this.rows.push(added);
      if (this.openPaths.has(row.title)) this.mark(added);
      // An error here would stop the terminal from drawing the rest of the list.
      try {
        decorate?.(marker);
      } catch (err) {
        console.error(err);
      }
    });
    this.term.write("\r\n");
  }

  /** Redraws the marks: drops the old ones and marks every row of the open file. */
  private markOpen(): void {
    for (const decoration of this.openMarks) decoration.dispose();
    this.openMarks = [];
    for (const row of this.rows)
      if (!row.marker.isDisposed && this.openPaths.has(row.title))
        this.mark(row);
  }

  /** A band from the row's start to the end of its name, the name in the accent. */
  private mark(row: ClickableRow): void {
    const colors = OPEN_FILE_COLORS[appearance().theme];
    const decoration = this.term.registerDecoration({
      marker: row.marker,
      x: 0,
      width: row.start + row.width + 1,
      backgroundColor: colors.background,
      foregroundColor: colors.foreground,
      layer: "bottom",
    });
    if (decoration) this.openMarks.push(decoration);
  }

  /**
   * Shows `entry`'s icon over the row's blank icon cells. It scrolls with the row and
   * goes away with it (a cleared screen disposes the marker and so the decoration). Each
   * render picks the current theme's colours, so a theme change recolours it.
   */
  private drawIcon(marker: IMarker, entry: DirEntry, dim: boolean): void {
    const decoration = this.term.registerDecoration({
      marker,
      x: INDENT.length,
      width: ICON_CELLS,
      layer: "top",
    });
    decoration?.onRender((element) => {
      const url = iconUrl(entry, appearance().theme);
      if (!url) return;
      let img = element.firstElementChild;
      if (!(img instanceof HTMLImageElement)) {
        // Clicks and hovers go through to the terminal, so the icon is part of the link.
        element.style.pointerEvents = "none";
        const created = document.createElement("img");
        created.className = dim ? "ls-icon dim" : "ls-icon";
        created.alt = "";
        element.append(created);
        img = created;
      }
      if (img.getAttribute("src") !== url) img.setAttribute("src", url);
    });
  }
}
