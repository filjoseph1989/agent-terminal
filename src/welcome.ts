// The banner written at the top of each new window, before the shell's first prompt.

const RESET = "\x1b[0m";
const BOLD = "\x1b[1m";
const DIM = "\x1b[2m";
const MAGENTA = "\x1b[35m";
const BLUE = "\x1b[34m";

/** Each tip: what to type, and what it does. */
const TIPS: readonly (readonly [string, string])[] = [
  ["ls · diff", "clickable lists: click a folder or file to open it"],
  ["edit <file>", "open a file in the editor (view for read-only)"],
  ["?question", "always ask Claude"],
  ["!command", "always run in the shell"],
  ["⌘J", "show or hide Claude"],
];

/** "Good morning" (5–11 h), "Good afternoon" (12–17 h) or "Good evening". */
export function greeting(hour: number): string {
  if (hour >= 5 && hour < 12) return "Good morning";
  if (hour >= 12 && hour < 18) return "Good afternoon";
  return "Good evening";
}

/** The welcome banner as terminal text (CRLF line ends), for the hour `hour`. */
export function welcome(version: string, hour: number): string {
  const width = Math.max(...TIPS.map(([keys]) => keys.length));
  const lines = [
    "",
    `  ${MAGENTA}◆${RESET} ${BOLD}Agent Terminal${RESET} ${DIM}${version}${RESET}`,
    `  ${greeting(hour)}. Type a command, or ask Claude in plain English.`,
    "",
    ...TIPS.map(
      ([keys, what]) =>
        `  ${BLUE}${keys.padEnd(width)}${RESET}  ${DIM}${what}${RESET}`,
    ),
    "",
  ];
  return lines.map((line) => `${line}\r\n`).join("");
}
