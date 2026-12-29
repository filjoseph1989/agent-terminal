// The user's settings file, ~/.config/agent-terminal/settings.json: theme and font.
// A bad value falls back to its default and is reported; the rest still applies.

export type ThemeSetting = "dark" | "light" | "system";

export interface Settings {
  theme: ThemeSetting;
  /** CSS font family for the terminals and editor; the built-in fonts follow it. */
  fontFamily: string;
  /** Text size in px when the app starts and after ⌘0. */
  fontSize: number;
}

export const DEFAULT_SETTINGS: Readonly<Settings> = {
  theme: "dark",
  fontFamily: "JetBrains Mono",
  fontSize: 13,
};

export const MIN_FONT_SIZE = 9;
export const MAX_FONT_SIZE = 28;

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
      default:
        problems.push(`${key}: unknown setting`);
    }
  }
  return { settings, problems };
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
