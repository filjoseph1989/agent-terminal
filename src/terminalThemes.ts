// Terminal colours for the dark and light themes. The dark one matches styles.css's
// default variables, the light one its `[data-theme="light"]` block.
import type { ITheme } from "@xterm/xterm";

import type { Theme } from "./appearance";

const dark: ITheme = {
  background: "#0e1116",
  foreground: "#d6dae0",
  cursor: "#d6dae0",
  selectionBackground: "#3a4250",
  scrollbarSliderBackground: "#ffffff1f",
  scrollbarSliderHoverBackground: "#ffffff38",
  scrollbarSliderActiveBackground: "#ffffff4d",
  // The ruler sits behind the scrollbar; blend its edge into the background.
  overviewRulerBorder: "#0e1116",
  black: "#1c2128",
  red: "#f47067",
  green: "#8ddb8c",
  yellow: "#e0b85a",
  blue: "#6cb6ff",
  magenta: "#dcbdfb",
  cyan: "#76e3ea",
  white: "#adbac7",
  brightBlack: "#636e7b",
  brightRed: "#ff938a",
  brightGreen: "#b4f1b4",
  brightYellow: "#f2cc60",
  brightBlue: "#96d0ff",
  brightMagenta: "#eedcff",
  brightCyan: "#b3f0ff",
  brightWhite: "#cdd9e5",
};

// White with a warm orange cursor and selection; colours dark enough to read on white.
const light: ITheme = {
  background: "#ffffff",
  foreground: "#1f1c1a",
  cursor: "#c2410c",
  cursorAccent: "#ffffff",
  selectionBackground: "#fbd6b8",
  scrollbarSliderBackground: "#0000001f",
  scrollbarSliderHoverBackground: "#00000038",
  scrollbarSliderActiveBackground: "#0000004d",
  overviewRulerBorder: "#ffffff",
  black: "#2a2623",
  red: "#c8281e",
  green: "#2f7d32",
  yellow: "#a15c00",
  blue: "#1d64c4",
  magenta: "#8a3fb8",
  cyan: "#0f7a80",
  white: "#6e6760",
  brightBlack: "#857d76",
  brightRed: "#e0462f",
  brightGreen: "#3d9a41",
  brightYellow: "#c2410c",
  brightBlue: "#3a7fdc",
  brightMagenta: "#a35bd0",
  brightCyan: "#1d959c",
  brightWhite: "#a39b94",
};

export const TERMINAL_THEMES: Readonly<Record<Theme, ITheme>> = { dark, light };

/**
 * The file open in the editor, marked in an `ls` or `diff` list: a band in the theme's
 * accent tint with the name in the accent (styles.css `--accent`). `#RRGGBB` only.
 */
export const OPEN_FILE_COLORS: Readonly<
  Record<Theme, { background: string; foreground: string }>
> = {
  dark: { background: "#18283b", foreground: "#6cb6ff" },
  light: { background: "#fdeadb", foreground: "#c2410c" },
};
