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

// Darker accents than the dark theme's, so text stays readable on white.
const light: ITheme = {
  background: "#ffffff",
  foreground: "#1f2328",
  cursor: "#1f2328",
  selectionBackground: "#b6d7ff",
  scrollbarSliderBackground: "#0000001f",
  scrollbarSliderHoverBackground: "#00000038",
  scrollbarSliderActiveBackground: "#0000004d",
  overviewRulerBorder: "#ffffff",
  black: "#24292f",
  red: "#cf222e",
  green: "#116329",
  yellow: "#9a6700",
  blue: "#0969da",
  magenta: "#8250df",
  cyan: "#1b7c83",
  white: "#6e7781",
  brightBlack: "#57606a",
  brightRed: "#a40e26",
  brightGreen: "#1a7f37",
  brightYellow: "#7d4e00",
  brightBlue: "#218bff",
  brightMagenta: "#a475f9",
  brightCyan: "#3192aa",
  brightWhite: "#8c959f",
};

export const TERMINAL_THEMES: Readonly<Record<Theme, ITheme>> = { dark, light };
