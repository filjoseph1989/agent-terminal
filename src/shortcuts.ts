// Rebindable app shortcuts, written like "cmd+shift+d" in the settings file's
// `keybindings`. Text size (⌘+ / ⌘− / ⌘0) and the menu's ⌘W / ⌘⇧W / ⌘Q stay fixed.

export type ShortcutAction =
  | "toggleClaude"
  | "commandPalette"
  | "openSettings"
  | "splitRight"
  | "splitDown"
  | "switchMode"
  | "paneLeft"
  | "paneRight"
  | "paneUp"
  | "paneDown";

export type Keybindings = Record<ShortcutAction, string>;

export const DEFAULT_KEYBINDINGS: Readonly<Keybindings> = {
  toggleClaude: "cmd+j",
  commandPalette: "cmd+k",
  openSettings: "cmd+,",
  splitRight: "cmd+d",
  splitDown: "cmd+shift+d",
  switchMode: "ctrl+space",
  paneLeft: "cmd+alt+left",
  paneRight: "cmd+alt+right",
  paneUp: "cmd+alt+up",
  paneDown: "cmd+alt+down",
};

export const SHORTCUT_ACTIONS = Object.keys(
  DEFAULT_KEYBINDINGS,
) as ShortcutAction[];

export interface Shortcut {
  cmd: boolean;
  ctrl: boolean;
  alt: boolean;
  shift: boolean;
  /** Lower-case letter or digit, a punctuation character, or a named key. */
  key: string;
}

/** Named keys: the name in the file → `KeyboardEvent.code` and how it's shown. */
const NAMED: Record<string, { code: string; label: string }> = {
  space: { code: "Space", label: "Space" },
  enter: { code: "Enter", label: "↩" },
  left: { code: "ArrowLeft", label: "←" },
  right: { code: "ArrowRight", label: "→" },
  up: { code: "ArrowUp", label: "↑" },
  down: { code: "ArrowDown", label: "↓" },
};

const PUNCTUATION: Record<string, string> = {
  ",": "Comma",
  ".": "Period",
  "/": "Slash",
  ";": "Semicolon",
  "'": "Quote",
  "[": "BracketLeft",
  "]": "BracketRight",
  "\\": "Backslash",
  "`": "Backquote",
  "-": "Minus",
  "=": "Equal",
};

const MODIFIERS: Record<string, keyof Omit<Shortcut, "key">> = {
  cmd: "cmd",
  ctrl: "ctrl",
  alt: "alt",
  opt: "alt",
  option: "alt",
  shift: "shift",
};

/** The physical key (`KeyboardEvent.code`) for a shortcut's key. */
function codeFor(key: string): string {
  if (/^[a-z]$/.test(key)) return `Key${key.toUpperCase()}`;
  if (/^[0-9]$/.test(key)) return `Digit${key}`;
  return NAMED[key]?.code ?? PUNCTUATION[key] ?? "";
}

/**
 * Reads "cmd+shift+d". It needs ⌘ or Ctrl, so it can't take keys the prompt line types;
 * `null` if it isn't a shortcut.
 */
export function parseShortcut(text: string): Shortcut | null {
  const parts = text.toLowerCase().replaceAll(" ", "").split("+");
  // "cmd++" ends in an empty part: the key is "+", which isn't supported.
  const key = parts.pop();
  if (!key || !codeFor(key)) return null;
  const shortcut: Shortcut = {
    cmd: false,
    ctrl: false,
    alt: false,
    shift: false,
    key,
  };
  for (const part of parts) {
    const modifier = MODIFIERS[part];
    if (!modifier || shortcut[modifier]) return null;
    shortcut[modifier] = true;
  }
  return shortcut.cmd || shortcut.ctrl ? shortcut : null;
}

/** True if `event` is `shortcut`: the same modifiers, and the key by name or position. */
export function matches(shortcut: Shortcut, event: KeyboardEvent): boolean {
  if (
    event.metaKey !== shortcut.cmd ||
    event.ctrlKey !== shortcut.ctrl ||
    event.altKey !== shortcut.alt ||
    event.shiftKey !== shortcut.shift
  )
    return false;
  // By position too: with ⌥ held, macOS turns the key into another character.
  return (
    event.code === codeFor(shortcut.key) ||
    event.key.toLowerCase() === shortcut.key
  );
}

/** How a shortcut is shown, e.g. "⌘⇧D" or "⌃Space". */
export function formatShortcut(shortcut: Shortcut): string {
  return [
    shortcut.ctrl ? "⌃" : "",
    shortcut.alt ? "⌥" : "",
    shortcut.shift ? "⇧" : "",
    shortcut.cmd ? "⌘" : "",
    NAMED[shortcut.key]?.label ?? shortcut.key.toUpperCase(),
  ].join("");
}

export type Keymap = Record<ShortcutAction, Shortcut>;

/** The bindings as shortcuts; the defaults are valid, so this never fails for them. */
export function keymap(bindings: Readonly<Keybindings>): Keymap {
  return Object.fromEntries(
    SHORTCUT_ACTIONS.map((action) => [
      action,
      parseShortcut(bindings[action]) ??
        (parseShortcut(DEFAULT_KEYBINDINGS[action]) as Shortcut),
    ]),
  ) as Keymap;
}

/** The action `event` triggers, if any; the first in {@link SHORTCUT_ACTIONS} wins a tie. */
export function actionFor(
  map: Readonly<Keymap>,
  event: KeyboardEvent,
): ShortcutAction | null {
  return SHORTCUT_ACTIONS.find((action) => matches(map[action], event)) ?? null;
}
