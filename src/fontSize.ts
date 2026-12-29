// Text size for the terminals, prompt line and editor: ⌘+ / ⌘− / ⌘0. Saved in
// localStorage and shared by every window. The settings file's `fontSize` is the base:
// where ⌘0 goes back to, and the size whenever that setting changes.
import { DEFAULT_SETTINGS, MAX_FONT_SIZE, MIN_FONT_SIZE } from "./settings";

const STORAGE_KEY = "fontSize";
/** The settings `fontSize` last applied, to spot when the user changes it. */
const BASE_KEY = "fontSizeBase";
export const DEFAULT_FONT_SIZE = DEFAULT_SETTINGS.fontSize;

const clamp = (size: number): number =>
  Math.min(MAX_FONT_SIZE, Math.max(MIN_FONT_SIZE, size));

let base = DEFAULT_FONT_SIZE;

/**
 * The size after pressing `key` with ⌘ (⌘0 goes to `resetTo`), or `null` if `key` isn't
 * a font-size key.
 */
export function nextFontSize(
  current: number,
  key: string,
  resetTo: number = base,
): number | null {
  switch (key) {
    case "=":
    case "+":
      return clamp(current + 1);
    case "-":
      return clamp(current - 1);
    case "0":
      return resetTo;
    default:
      return null;
  }
}

function load(): number {
  const saved = Number(localStorage.getItem(STORAGE_KEY));
  return Number.isFinite(saved) && saved > 0 ? clamp(saved) : base;
}

/** Loaded from storage by {@link initFontSize}. */
let size = DEFAULT_FONT_SIZE;
const listeners = new Set<(size: number) => void>();

function apply(next: number): void {
  size = next;
  document.documentElement.style.setProperty("--font-size", `${size}px`);
  for (const listener of listeners) listener(size);
}

export function fontSize(): number {
  return size;
}

export function setFontSize(next: number): void {
  if (next === size) return;
  localStorage.setItem(STORAGE_KEY, String(next));
  apply(next);
}

/**
 * Sets the base size from settings. When it differs from the last one applied, the
 * text switches to it (otherwise ⌘+ / ⌘− adjustments are kept).
 */
export function setBaseFontSize(next: number): void {
  base = clamp(next);
  if (localStorage.getItem(BASE_KEY) === String(base)) return;
  localStorage.setItem(BASE_KEY, String(base));
  setFontSize(base);
}

/** Calls `listener` on every change. Returns a function that stops it. */
export function onFontSize(listener: (size: number) => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** Sets the CSS variable and follows changes made in other windows. Call once at startup. */
export function initFontSize(): void {
  apply(load());
  window.addEventListener("storage", (event) => {
    if (event.key === STORAGE_KEY) apply(load());
  });
}
