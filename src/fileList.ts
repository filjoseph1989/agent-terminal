// Draws the app's `ls` output into the terminal and makes each name clickable.
import type { IMarker, Terminal } from "@xterm/xterm";

import type { DirEntry, Listing } from "./ipc";
import { cellWidth, layout, safeName, sortEntries, type Cell } from "./listing";

const RESET = "\x1b[0m";
const DIM = "\x1b[2m";
const RED = "\x1b[31m";
/** zsh's prompt from integration.zsh (`%F{8}❯%f `), redrawn after the list. */
const PROMPT = "\x1b[90m❯\x1b[39m ";

function color(entry: DirEntry): string {
  if (entry.kind === "dir") return "\x1b[1;34m";
  if (entry.symlink) return "\x1b[36m";
  if (entry.kind === "executable") return "\x1b[32m";
  if (entry.kind === "other") return "\x1b[33m";
  return "";
}

interface Row {
  /** Follows the row as the terminal scrolls; disposed when it leaves the scrollback. */
  marker: IMarker;
  cells: Cell[];
}

export class FileList {
  private rows: Row[] = [];

  constructor(
    private readonly term: Terminal,
    private readonly onOpen: (entry: DirEntry) => void,
  ) {
    term.registerLinkProvider({
      provideLinks: (y, callback) => {
        const row = this.rows.find(
          (r) => !r.marker.isDisposed && r.marker.line === y - 1,
        );
        if (!row) {
          callback(undefined);
          return;
        }
        callback(
          row.cells.map((cell) => ({
            range: {
              start: { x: cell.column + 1, y },
              end: { x: cell.column + cellWidth(cell.text), y },
            },
            text: cell.entry.path,
            decorations: { pointerCursor: true, underline: true },
            activate: () => {
              this.onOpen(cell.entry);
            },
          })),
        );
      },
    });
  }

  /**
   * Writes `command` and its listings after the shell's prompt, then draws the prompt
   * again. The shell's cursor column is unchanged, so its line editor keeps working.
   */
  show(command: string, listings: readonly Listing[]): void {
    this.rows = this.rows.filter((row) => !row.marker.isDisposed);
    this.line(safeName(command));
    const headers = listings.length > 1;
    listings.forEach((listing, index) => {
      if (headers) {
        if (index > 0) this.line("");
        this.line(`${safeName(listing.target)}:`);
      }
      if (listing.error) {
        this.line(`${RED}ls: ${safeName(listing.error)}${RESET}`);
        return;
      }
      if (listing.entries.length === 0) {
        this.line(`${DIM}(empty folder)${RESET}`);
        return;
      }
      for (const cells of layout(
        sortEntries(listing.entries),
        this.term.cols,
      )) {
        this.row(cells);
      }
      if (listing.omitted > 0) {
        this.line(`${DIM}… ${listing.omitted} more not shown${RESET}`);
      }
    });
    this.term.write(PROMPT);
  }

  private line(text: string): void {
    this.term.write(`${text}\r\n`);
  }

  private row(cells: Cell[]): void {
    let text = "";
    let at = 0;
    for (const cell of cells) {
      text +=
        " ".repeat(cell.column - at) + color(cell.entry) + cell.text + RESET;
      at = cell.column + cellWidth(cell.text);
    }
    // The marker goes on the row once it's written, before the line break moves the cursor.
    this.term.write(text, () => {
      const marker = this.term.registerMarker(0);
      this.rows.push({ marker, cells });
    });
    this.term.write("\r\n");
  }
}
