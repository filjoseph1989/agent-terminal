// Draws the app's `ls` output into the terminal, one name per line, each clickable.
import type { IMarker, Terminal } from "@xterm/xterm";

import type { DirEntry, Listing } from "./ipc";
import { cellWidth, label, safeName, sortEntries } from "./listing";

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

interface ClickableRow {
  /** Follows the row as the terminal scrolls; disposed when it leaves the scrollback. */
  marker: IMarker;
  entry: DirEntry;
  /** The name's width in cells; it starts at the first column. */
  width: number;
}

export class FileList {
  private rows: ClickableRow[] = [];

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
        callback([
          {
            range: {
              start: { x: 1, y },
              end: { x: row.width, y },
            },
            text: row.entry.path,
            decorations: { pointerCursor: true, underline: true },
            activate: () => {
              this.onOpen(row.entry);
            },
          },
        ]);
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
      for (const entry of sortEntries(listing.entries)) {
        const name = label(entry);
        this.clickable(`${color(entry)}${name}${RESET}`, {
          entry,
          width: cellWidth(name),
        });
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

  private clickable(text: string, row: Omit<ClickableRow, "marker">): void {
    // The marker goes on the row once it's written, before the line break moves the cursor.
    this.term.write(text, () => {
      this.rows.push({ ...row, marker: this.term.registerMarker(0) });
    });
    this.term.write("\r\n");
  }
}
