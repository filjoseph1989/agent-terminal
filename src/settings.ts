// The user's settings file, ~/.config/agent-terminal/settings.json: theme, font, extra
// `claude` flags, column width and shortcuts. A bad value falls back to its default and
// is reported; the rest still applies.
import {
  DEFAULT_KEYBINDINGS,
  formatShortcut,
  keymap,
  parseShortcut,
  SHORTCUT_ACTIONS,
  type Keybindings,
  type ShortcutAction,
} from "./shortcuts";

export type ThemeSetting = "dark" | "light" | "system";

export interface Settings {
  theme: ThemeSetting;
  /** CSS font family for the terminals and editor; the built-in fonts follow it. */
  fontFamily: string;
  /** Text size in px when the app starts and after ⌘0. */
  fontSize: number;
  /** Added to every `claude` start, e.g. ["--model", "opus"]. */
  claudeArgs: string[];
  /** A new column's width while the row slides, as a share of the view. */
  columnWidth: number;
  /** Every action's shortcut; the file only needs the ones it changes. */
  keybindings: Keybindings;
}

export const DEFAULT_SETTINGS: Readonly<Settings> = {
  theme: "dark",
  fontFamily: "JetBrains Mono",
  fontSize: 13,
  claudeArgs: [],
  columnWidth: 0.5,
  keybindings: { ...DEFAULT_KEYBINDINGS },
};

export const MIN_FONT_SIZE = 9;
export const MAX_FONT_SIZE = 28;
export const MIN_COLUMN_WIDTH = 0.25;
export const MAX_COLUMN_WIDTH = 1;
/** The app passes its own `--settings` (for the hooks), so the file can't. */
const RESERVED_CLAUDE_FLAG = "--settings";

/** Written when the file doesn't exist yet. */
export const DEFAULT_SETTINGS_TEXT = `${JSON.stringify(DEFAULT_SETTINGS, null, 2)}\n`;

const THEMES: readonly ThemeSetting[] = ["dark", "light", "system"];

export interface ParsedSettings {
  settings: Settings;
  /** Readable problems, e.g. `theme: use "dark", "light" or "system"`. */
  problems: string[];
}

/** Reads the file's text; unknown keys are reported, bad values replaced by defaults. */
export function parseSettings(text: string): ParsedSettings {
  const settings: Settings = { ...DEFAULT_SETTINGS };
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch (err) {
    return {
      settings,
      problems: [
        `not valid JSON (${err instanceof Error ? err.message : String(err)})`,
      ],
    };
  }
  if (typeof raw !== "object" || raw === null || Array.isArray(raw))
    return {
      settings,
      problems: ['expected an object like { "theme": "dark" }'],
    };

  const problems: string[] = [];
  for (const [key, value] of Object.entries(raw)) {
    switch (key) {
      case "theme":
        if (THEMES.includes(value as ThemeSetting))
          settings.theme = value as ThemeSetting;
        else problems.push('theme: use "dark", "light" or "system"');
        break;
      case "fontFamily":
        if (typeof value === "string" && value.trim())
          settings.fontFamily = value.trim();
        else
          problems.push('fontFamily: use a font name, e.g. "JetBrains Mono"');
        break;
      case "fontSize":
        if (
          typeof value === "number" &&
          Number.isInteger(value) &&
          value >= MIN_FONT_SIZE &&
          value <= MAX_FONT_SIZE
        )
          settings.fontSize = value;
        else
          problems.push(
            `fontSize: use a whole number from ${MIN_FONT_SIZE} to ${MAX_FONT_SIZE}`,
          );
        break;
      case "claudeArgs":
        if (
          Array.isArray(value) &&
          value.every((arg) => typeof arg === "string" && arg !== "")
        ) {
          const args = value as string[];
          if (args.some(isReservedFlag))
            problems.push(
              `claudeArgs: ${RESERVED_CLAUDE_FLAG} is set by the app, leave it out`,
            );
          else settings.claudeArgs = args;
        } else
          problems.push(
            'claudeArgs: use a list of words, e.g. ["--model", "opus"]',
          );
        break;
      case "columnWidth":
        if (
          typeof value === "number" &&
          value >= MIN_COLUMN_WIDTH &&
          value <= MAX_COLUMN_WIDTH
        )
          settings.columnWidth = value;
        else
          problems.push(
            `columnWidth: use a share of the view from ${MIN_COLUMN_WIDTH} to ${MAX_COLUMN_WIDTH}, e.g. 0.5`,
          );
        break;
      case "keybindings":
        settings.keybindings = parseKeybindings(value, problems);
        break;
      default:
        problems.push(`${key}: unknown setting`);
    }
  }
  return { settings, problems };
}

function isReservedFlag(arg: string): boolean {
  return (
    arg === RESERVED_CLAUDE_FLAG || arg.startsWith(`${RESERVED_CLAUDE_FLAG}=`)
  );
}

/** The defaults with the file's changes; bad or clashing ones are reported and skipped. */
function parseKeybindings(raw: unknown, problems: string[]): Keybindings {
  const bindings: Keybindings = { ...DEFAULT_KEYBINDINGS };
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
    problems.push(
      'keybindings: expected an object like { "splitRight": "cmd+d" }',
    );
    return bindings;
  }
  for (const [action, text] of Object.entries(raw)) {
    if (!SHORTCUT_ACTIONS.includes(action as ShortcutAction))
      problems.push(
        `keybindings.${action}: unknown action (use ${SHORTCUT_ACTIONS.join(", ")})`,
      );
    else if (typeof text !== "string" || !parseShortcut(text))
      problems.push(
        `keybindings.${action}: use ⌘ or Ctrl with a key, e.g. "cmd+shift+d"`,
      );
    else bindings[action as ShortcutAction] = text;
  }
  // Two actions on one key: a changed one goes back to its default; a default that a
  // changed one took is reported (the earlier action in the list keeps the key).
  const map = keymap(bindings);
  const seen = new Map<string, ShortcutAction>();
  for (const action of SHORTCUT_ACTIONS) {
    const shown = formatShortcut(map[action]);
    const other = seen.get(shown);
    if (!other) seen.set(shown, action);
    else if (bindings[action] !== DEFAULT_KEYBINDINGS[action]) {
      problems.push(`keybindings.${action}: ${shown} is already ${other}`);
      bindings[action] = DEFAULT_KEYBINDINGS[action];
    } else
      problems.push(
        `keybindings.${action}: its key ${shown} is now ${other}, give it another one`,
      );
  }
  return bindings;
}

/**
 * A CSS font-family list: the chosen font, then the built-in fallbacks. Names are quoted,
 * so a font with spaces (or odd characters) can't break the CSS.
 */
export function fontStack(fontFamily: string): string {
  const fonts = [fontFamily, "JetBrains Mono", "Menlo"].filter(
    (font, index, all) => all.indexOf(font) === index,
  );
  return [...fonts.map((font) => JSON.stringify(font)), "monospace"].join(", ");
}
