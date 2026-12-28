// The app's own `ls`: every entry (hidden ones included), one name per line with an icon.
// Parses the command and orders the names; drawing them clickable is in fileList.ts.
import type { DirEntry } from "./ipc";
import { unescapeSpaces } from "./paths";

export interface LsRequest {
  /** Folders or files to list; empty means the current folder. */
  targets: string[];
}

/** Flags that only change the format or add hidden files, both covered by our list. */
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
  const request: LsRequest = { targets: [] };
  let flagsDone = false;
  for (const word of words) {
    if (SHELL_SYNTAX.test(word.replace(/\\ /g, ""))) return null;
    if (!flagsDone && word === "--") {
      flagsDone = true;
    } else if (!flagsDone && word.startsWith("-") && word !== "-") {
      if (!ALLOWED_FLAGS.test(word)) return null;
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

/** How an entry's name is shown: safe, with `/` after folders. */
export function label(entry: DirEntry): string {
  return safeName(entry.name) + (entry.kind === "dir" ? "/" : "");
}

/**
 * `..` first, then folders, then files, with hidden (dot) entries at the end of each
 * group. Within a group, like Finder: case-insensitive, numbers in order.
 */
export function sortEntries(entries: readonly DirEntry[]): DirEntry[] {
  const collator = new Intl.Collator(undefined, {
    numeric: true,
    sensitivity: "base",
  });
  const rank = (entry: DirEntry): number =>
    entry.name === ".."
      ? 0
      : (entry.kind === "dir" ? 1 : 3) + (isHidden(entry) ? 1 : 0);
  return [...entries].sort(
    (a, b) => rank(a) - rank(b) || collator.compare(a.name, b.name),
  );
}

/** What an entry is, for its icon and colour. */
export type EntryType =
  | "parent"
  | "dir"
  | "symlink"
  | "executable"
  | "image"
  | "doc"
  | "code"
  | "config"
  | "archive"
  | "other"
  | "file";

const EXTENSION_TYPES: Record<string, EntryType> = {};
for (const [type, extensions] of [
  ["image", "png jpg jpeg gif webp svg ico bmp tiff heic avif"],
  ["doc", "md markdown mdx txt rst pdf adoc org rtf doc docx"],
  [
    "code",
    "ts tsx js jsx mjs cjs rs py go rb php java kt swift c h cc cpp hpp cs m " +
      "sh zsh bash fish lua dart scala ex exs erl hs vue svelte css scss sass " +
      "less html htm sql",
  ],
  [
    "config",
    "json jsonc json5 yaml yml toml ini conf cfg env lock xml plist properties",
  ],
  ["archive", "zip tar gz tgz bz2 xz 7z rar dmg pkg iso"],
] as const) {
  for (const ext of extensions.split(" ")) EXTENSION_TYPES[ext] = type;
}
/** Config files known by name rather than extension. */
const CONFIG_NAMES = new Set([
  "makefile",
  "dockerfile",
  "license",
  ".gitignore",
  ".gitattributes",
  ".editorconfig",
  ".npmrc",
  ".prettierrc",
  ".prettierignore",
  ".env",
]);

export function entryType(entry: DirEntry): EntryType {
  if (entry.name === "..") return "parent";
  if (entry.kind === "dir") return "dir";
  if (entry.symlink) return "symlink";
  if (entry.kind === "other") return "other";
  const name = entry.name.toLowerCase();
  if (CONFIG_NAMES.has(name) || name.startsWith(".env.")) return "config";
  const dot = name.lastIndexOf(".");
  const type = dot > 0 ? EXTENSION_TYPES[name.slice(dot + 1)] : undefined;
  if (type) return type;
  return entry.kind === "executable" ? "executable" : "file";
}

function plural(count: number, word: string): string {
  return `${count} ${word}${count === 1 ? "" : "s"}`;
}

/** `3 folders, 5 files` (the `..` entry isn't counted). */
export function countEntries(entries: readonly DirEntry[]): string {
  const listed = entries.filter((e) => e.name !== "..");
  const folders = listed.filter((e) => e.kind === "dir").length;
  return `${plural(folders, "folder")}, ${plural(listed.length - folders, "file")}`;
}

/** Hidden entries (dot files) are shown dimmed. */
export function isHidden(entry: DirEntry): boolean {
  return entry.name.startsWith(".") && entry.name !== "..";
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
