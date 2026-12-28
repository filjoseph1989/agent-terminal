// Draws the app's clickable lists into the terminal: `ls` (an icon and name per line) and
// `diff` (changed files with their git status).
import type { IMarker, Terminal } from "@xterm/xterm";

import type { ChangedFile, DirEntry, Listing } from "./ipc";
import {
  cellWidth,
  entryType,
  isHidden,
  label,
  safeName,
  sortEntries,
  type EntryType,
} from "./listing";

const RESET = "\x1b[0m";
const DIM = "\x1b[2m";
const RED = "\x1b[31m";
const GREEN = "\x1b[32m";
const YELLOW = "\x1b[33m";
const BLUE = "\x1b[34m";
const MAGENTA = "\x1b[35m";
const CYAN = "\x1b[36m";
const GRAY = "\x1b[90m";
const WHITE = "\x1b[97m";
/** zsh's prompt from integration.zsh (`%F{8}❯%f `), redrawn after the list. */
const PROMPT = "\x1b[90m❯\x1b[39m ";

/** Each type's icon (one cell wide), the icon's colour and the name's colour. */
const STYLES: Readonly<
  Record<EntryType, { icon: string; color: string; name: string }>
> = {
  parent: { icon: "↑", color: GRAY, name: GRAY },
  dir: { icon: "▸", color: BLUE, name: "\x1b[1;34m" },
  symlink: { icon: "↪", color: CYAN, name: CYAN },
  executable: { icon: "✱", color: GREEN, name: GREEN },
  image: { icon: "◆", color: MAGENTA, name: "" },
  doc: { icon: "≡", color: WHITE, name: "" },
  code: { icon: "◇", color: YELLOW, name: "" },
  config: { icon: "∗", color: GRAY, name: "" },
  archive: { icon: "▣", color: RED, name: "" },
  other: { icon: "?", color: YELLOW, name: YELLOW },
  file: { icon: "·", color: GRAY, name: "" },
};
const INDENT = "  ";

function plural(count: number, word: string): string {
  return `${count} ${word}${count === 1 ? "" : "s"}`;
}

/** `3 folders, 5 files` (the `..` entry isn't counted). */
function counts(entries: readonly DirEntry[]): string {
  const listed = entries.filter((e) => e.name !== "..");
  const folders = listed.filter((e) => e.kind === "dir").length;
  return `${plural(folders, "folder")}, ${plural(listed.length - folders, "file")}`;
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
  /** Shown by the terminal while hovering. */
  title: string;
  activate: () => void;
}

export class FileList {
  private rows: ClickableRow[] = [];

  constructor(private readonly term: Terminal) {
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
            // The terminal may keep a link from a list that was since cleared; ignore it.
            activate: () => {
              if (!row.marker.isDisposed) row.activate();
            },
          },
        ]);
      },
    });
  }

  /**
   * Writes `command` and its listings after the shell's prompt, then draws the prompt
   * again. The shell's cursor column is unchanged, so its line editor keeps working.
   * `here` is how to show the current folder (the `.` target) in a listing's header.
   */
  showListings(
    command: string,
    listings: readonly Listing[],
    here: string,
    onOpen: (entry: DirEntry) => void,
  ): void {
    this.begin(command);
    listings.forEach((listing, index) => {
      if (index > 0) this.line("");
      const where = listing.target === "." ? here : safeName(listing.target);
      if (listing.error) {
        this.line(`${RED}ls: ${safeName(listing.error)}${RESET}`);
        return;
      }
      this.line(`${DIM}${where} · ${counts(listing.entries)}${RESET}`);
      for (const entry of sortEntries(listing.entries)) {
        const name = label(entry);
        const style = STYLES[entryType(entry)];
        const nameColor = isHidden(entry) ? DIM : style.name;
        this.clickable(
          `${INDENT}${style.color}${style.icon}${RESET} ${nameColor}${name}${RESET}`,
          {
            start: INDENT.length,
            width: 2 + cellWidth(name),
            title: entry.path,
            activate: () => {
              onOpen(entry);
            },
          },
        );
      }
      if (listing.omitted > 0) {
        this.line(`${INDENT}${DIM}… ${listing.omitted} more not shown${RESET}`);
      }
    });
    this.term.write(PROMPT);
  }

  /** Like {@link showListings}, for uncommitted files: status code, then a clickable path. */
  showChanges(
    command: string,
    files: readonly ChangedFile[],
    onOpen: (file: ChangedFile) => void,
  ): void {
    this.begin(command);
    const count = `${files.length} changed file${files.length === 1 ? "" : "s"}`;
    this.line(`${DIM}${count}, click one to open it:${RESET}`);
    for (const file of files) {
      const status = `${statusColor(file.status)}${file.status.padEnd(2)}${RESET} `;
      const name = safeName(file.display);
      if (isDeleted(file)) {
        this.line(`${status}${DIM}${name} (deleted)${RESET}`);
        continue;
      }
      this.clickable(`${status}${name}`, {
        start: 3,
        width: cellWidth(name),
        title: file.path,
        activate: () => {
          onOpen(file);
        },
      });
    }
    this.term.write(PROMPT);
  }

  private begin(command: string): void {
    this.rows = this.rows.filter((row) => !row.marker.isDisposed);
    this.line(safeName(command));
  }

  private line(text: string): void {
    this.term.write(`${text}\r\n`);
  }

  private clickable(text: string, row: Omit<ClickableRow, "marker">): void {
    // The marker goes on the row once it's written, before the line break moves the cursor.
    this.term.write(text, () => {
      this.rows.push({ ...row, marker: this.term.registerMarker(0) });
    });
    this.term.write("\r\n");
  }
}
