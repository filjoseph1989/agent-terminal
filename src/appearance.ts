// The app's look from settings: dark or light (or following macOS), and the font. Sets
// `data-theme` and `--font-family` on the page; terminals and the editor listen for
// changes, as CSS doesn't reach them.
import { setWindowTheme } from "./ipc";
import { DEFAULT_SETTINGS, fontStack, type ThemeSetting } from "./settings";

export type Theme = "dark" | "light";

export interface Appearance {
  theme: Theme;
  /** A full CSS font-family list. */
  fontFamily: string;
}

/** The theme last applied, so the page starts in it before the settings file is read. */
const THEME_KEY = "appearance:theme";

const systemDark = window.matchMedia("(prefers-color-scheme: dark)");
let themeSetting: ThemeSetting = DEFAULT_SETTINGS.theme;
let current: Appearance = {
  theme: localStorage.getItem(THEME_KEY) === "light" ? "light" : "dark",
  fontFamily: fontStack(DEFAULT_SETTINGS.fontFamily),
};
document.documentElement.dataset.theme = current.theme;
const listeners = new Set<(appearance: Appearance) => void>();

export function appearance(): Appearance {
  return current;
}

/** Calls `listener` on every change. Returns a function that stops it. */
export function onAppearance(
  listener: (appearance: Appearance) => void,
): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** Applies the theme and font settings. */
export function setAppearance(theme: ThemeSetting, fontFamily: string): void {
  themeSetting = theme;
  update(fontStack(fontFamily));
}

function update(fontFamily: string): void {
  const theme: Theme =
    themeSetting === "system"
      ? systemDark.matches
        ? "dark"
        : "light"
      : themeSetting;
  if (theme === current.theme && fontFamily === current.fontFamily) return;
  current = { theme, fontFamily };
  const root = document.documentElement;
  root.dataset.theme = theme;
  localStorage.setItem(THEME_KEY, theme);
  // The window's own background shows while resizing; keep it on the theme too.
  setWindowTheme(theme === "light").catch((err: unknown) => {
    console.error(err);
  });
  root.style.setProperty("--font-family", fontFamily);
  for (const listener of listeners) listener(current);
}

// "system" follows macOS switching between light and dark.
systemDark.addEventListener("change", () => {
  if (themeSetting === "system") update(current.fontFamily);
});
