// Path helpers for the prompt line.

/** Shortens `home` to `~` for display. */
export function displayPath(path: string, home: string): string {
  if (path === home) return "~";
  return path.startsWith(`${home}/`) ? `~${path.slice(home.length)}` : path;
}

/** The last word of `line` (backslash-escaped spaces don't split words) and where it starts. */
export function lastToken(line: string): { start: number; token: string } {
  const match = /(?:\\ |[^\s])*$/.exec(line);
  const token = match?.[0] ?? "";
  return { start: line.length - token.length, token };
}

export const unescapeSpaces = (text: string): string =>
  text.replace(/\\ /g, " ");
export const escapeSpaces = (text: string): string => text.replace(/ /g, "\\ ");

/** Quotes `text` for the shell when it has anything but safe characters. */
export function shellQuote(text: string): string {
  return /^[\w@%+=:,./-]+$/.test(text)
    ? text
    : `'${text.replace(/'/g, "'\\''")}'`;
}

export function commonPrefix(items: readonly string[]): string {
  if (items.length === 0) return "";
  let prefix = items[0] ?? "";
  for (const item of items) {
    while (!item.startsWith(prefix)) prefix = prefix.slice(0, -1);
  }
  return prefix;
}

/** `path` resolved against the folder `dir`, with `.` and `..` removed (lexically). */
export function resolvePath(dir: string, path: string): string {
  const parts: string[] = [];
  const full = path.startsWith("/") ? path : `${dir}/${path}`;
  for (const part of full.split("/")) {
    if (part === "..") parts.pop();
    else if (part && part !== ".") parts.push(part);
  }
  return `/${parts.join("/")}`;
}

/** `to` written relative to the folder `from` (both absolute), e.g. `../lib/a.ts`. */
export function relativePath(from: string, to: string): string {
  const base = resolvePath(from, ".").split("/").filter(Boolean);
  const target = resolvePath(from, to).split("/").filter(Boolean);
  let shared = 0;
  while (
    shared < base.length &&
    shared < target.length &&
    base[shared] === target[shared]
  )
    shared += 1;
  const up = base.slice(shared).map(() => "..");
  return [...up, ...target.slice(shared)].join("/") || ".";
}
