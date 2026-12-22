// The app's own `ls`: parses the command and lays out a clean, column-based list of
// names. Drawing it into the terminal and making it clickable is in fileList.ts.
import type { DirEntry } from "./ipc";
import { unescapeSpaces } from "./paths";

export interface LsRequest {
  /** Folders or files to list; empty means the current folder. */
  targets: string[];
  /** Include hidden (dot) entries: `-a` / `-A`. */
  all: boolean;
}

/** Flags that only change the format (which we replace) or add hidden files. */
const ALLOWED_FLAGS = /^-[aAlh1GF]+$/;
/** Anything that needs the real shell: pipes, redirects, globs, quotes, variables… */
const SHELL_SYNTAX = /[|&;<>()$`*?[\]{}!"'\\]/;

/**
 * Reads `ls` arguments, or returns `null` when the real `ls` should run instead
 * (shell syntax, or flags like `-t` or `-R` that change what is listed or its order).
 */
export function parseLs(args: string): LsRequest | null {
  // Backslash-escaped spaces are fine; any other backslash is shell syntax.
  const words = args
    .trim()
    .split(/(?<!\\)\s+/)
    .filter(Boolean);
  const request: LsRequest = { targets: [], all: false };
  let flagsDone = false;
  for (const word of words) {
    if (SHELL_SYNTAX.test(word.replace(/\\ /g, ""))) return null;
    if (!flagsDone && word === "--") {
      flagsDone = true;
    } else if (!flagsDone && word.startsWith("-") && word !== "-") {
      if (!ALLOWED_FLAGS.test(word)) return null;
      if (/[aA]/.test(word)) request.all = true;
    } else {
      request.targets.push(unescapeSpaces(word));
    }
  }
  return request;
}

/** Shows control characters (which could drive the terminal) as `?`, like `ls` does. */
export function safeName(name: string): string {
  // eslint-disable-next-line no-control-regex
  return name.replace(/[\u0000-\u001f\u007f-\u009f]/g, "?");
}

/** How an entry is shown: its safe name, plus `/` for folders. */
export function label(entry: DirEntry): string {
  return safeName(entry.name) + (entry.kind === "dir" ? "/" : "");
}

/** Sorted like Finder: case-insensitive, with numbers in numeric order. */
export function sortEntries(entries: readonly DirEntry[]): DirEntry[] {
  const collator = new Intl.Collator(undefined, {
    numeric: true,
    sensitivity: "base",
  });
  return [...entries].sort((a, b) => collator.compare(a.name, b.name));
}

export interface Cell {
  entry: DirEntry;
  text: string;
  /** 0-based terminal column where the name starts. */
  column: number;
}

/** Terminal cells `text` takes: wide (CJK, emoji) characters take two. */
export function cellWidth(text: string): number {
  let width = 0;
  for (const char of text) {
    const code = char.codePointAt(0) ?? 0;
    const wide =
      (code >= 0x1100 && code <= 0x115f) ||
      (code >= 0x2e80 && code <= 0xa4cf) ||
      (code >= 0xac00 && code <= 0xd7a3) ||
      (code >= 0xf900 && code <= 0xfaff) ||
      (code >= 0xfe30 && code <= 0xfe4f) ||
      (code >= 0xff00 && code <= 0xff60) ||
      (code >= 0xffe0 && code <= 0xffe6) ||
      (code >= 0x1f300 && code <= 0x1faff) ||
      (code >= 0x20000 && code <= 0x3fffd);
    width += wide ? 2 : 1;
  }
  return width;
}

const GAP = 2;

/**
 * Arranges entries in columns that fit `width` terminal cells, filled top to bottom
 * like `ls`. Returns one array of cells per row.
 */
export function layout(entries: readonly DirEntry[], width: number): Cell[][] {
  if (entries.length === 0) return [];
  const labels = entries.map((entry) => ({ entry, text: label(entry) }));
  const columnWidth = Math.max(...labels.map((l) => cellWidth(l.text))) + GAP;
  const maxColumns = Math.max(1, Math.floor((width + GAP) / columnWidth));
  const rows = Math.ceil(labels.length / maxColumns);
  // Fewest columns that still need only `rows` rows, so the last column isn't nearly empty.
  const columns = Math.ceil(labels.length / rows);

  const grid: Cell[][] = Array.from({ length: rows }, () => []);
  for (let column = 0; column < columns; column += 1) {
    for (let row = 0; row < rows; row += 1) {
      const item = labels[column * rows + row];
      if (item) grid[row]?.push({ ...item, column: column * columnWidth });
    }
  }
  return grid;
}
