// Text size for the terminals, prompt line and editor: ⌘+ / ⌘− / ⌘0. Saved in
// localStorage and shared by every window.

const STORAGE_KEY = "fontSize";
export const DEFAULT_FONT_SIZE = 13;
const MIN = 9;
const MAX = 28;

const clamp = (size: number): number => Math.min(MAX, Math.max(MIN, size));

/** The size after pressing `key` with ⌘, or `null` if `key` isn't a font-size key. */
export function nextFontSize(current: number, key: string): number | null {
  switch (key) {
    case "=":
    case "+":
      return clamp(current + 1);
    case "-":
      return clamp(current - 1);
    case "0":
      return DEFAULT_FONT_SIZE;
    default:
      return null;
  }
}

function load(): number {
  const saved = Number(localStorage.getItem(STORAGE_KEY));
  return Number.isFinite(saved) && saved > 0 ? clamp(saved) : DEFAULT_FONT_SIZE;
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
