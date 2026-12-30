import { describe, expect, it } from "vitest";

import {
  DEFAULT_SETTINGS,
  DEFAULT_SETTINGS_TEXT,
  fontStack,
  parseSettings,
} from "./settings";

describe("parseSettings", () => {
  it("takes extra claude flags but not --settings", () => {
    expect(
      parseSettings('{ "claudeArgs": ["--model", "opus"] }').settings
        .claudeArgs,
    ).toEqual(["--model", "opus"]);
    for (const bad of [
      '["--settings", "x"]',
      '["--settings=x"]',
      '"--model"',
      '[""]',
    ]) {
      const { settings, problems } = parseSettings(`{ "claudeArgs": ${bad} }`);
      expect(settings.claudeArgs).toEqual([]);
      expect(problems[0]).toMatch(/^claudeArgs:/);
    }
  });

  it("takes a column width from a quarter to all of the view", () => {
    expect(parseSettings('{ "columnWidth": 0.4 }').settings.columnWidth).toBe(
      0.4,
    );
    for (const bad of ["0.1", "1.5", '"half"']) {
      const { settings, problems } = parseSettings(`{ "columnWidth": ${bad} }`);
      expect(settings.columnWidth).toBe(DEFAULT_SETTINGS.columnWidth);
      expect(problems[0]).toMatch(/^columnWidth:/);
    }
  });

  it("changes only the shortcuts the file lists", () => {
    const { settings, problems } = parseSettings(
      '{ "keybindings": { "splitRight": "cmd+e" } }',
    );
    expect(settings.keybindings).toEqual({
      ...DEFAULT_SETTINGS.keybindings,
      splitRight: "cmd+e",
    });
    expect(problems).toEqual([]);
  });

  it("reports bad, unknown and clashing shortcuts", () => {
    const { settings, problems } = parseSettings(
      JSON.stringify({
        keybindings: {
          splitRight: "d",
          zoom: "cmd+z",
          splitDown: "cmd+j",
          switchMode: "cmd+k",
        },
      }),
    );
    expect(problems).toEqual([
      expect.stringMatching(/^keybindings\.splitRight: use/),
      expect.stringMatching(/^keybindings\.zoom: unknown action/),
      "keybindings.splitDown: ⌘J is already toggleClaude",
      "keybindings.switchMode: ⌘K is already commandPalette",
    ]);
    expect(settings.keybindings).toEqual(DEFAULT_SETTINGS.keybindings);
  });

  it("says when a changed shortcut takes another action's default", () => {
    const { settings, problems } = parseSettings(
      '{ "keybindings": { "toggleClaude": "cmd+d" } }',
    );
    expect(settings.keybindings.toggleClaude).toBe("cmd+d");
    expect(problems).toEqual([
      "keybindings.splitRight: its key ⌘D is now toggleClaude, give it another one",
    ]);
  });

  it("reads the default file back as the defaults", () => {
    expect(parseSettings(DEFAULT_SETTINGS_TEXT)).toEqual({
      settings: DEFAULT_SETTINGS,
      problems: [],
    });
  });

  it("takes valid values and keeps defaults for missing ones", () => {
    const { settings, problems } = parseSettings(
      '{ "theme": "light", "fontSize": 15 }',
    );
    expect(settings).toEqual({
      ...DEFAULT_SETTINGS,
      theme: "light",
      fontSize: 15,
    });
    expect(problems).toEqual([]);
  });

  it("replaces bad values with defaults and says why", () => {
    const { settings, problems } = parseSettings(
      '{ "theme": "blue", "fontSize": 40, "fontFamily": "", "colour": 1 }',
    );
    expect(settings).toEqual(DEFAULT_SETTINGS);
    expect(problems).toHaveLength(4);
    expect(problems[0]).toMatch(/^theme:/);
    expect(problems[3]).toBe("colour: unknown setting");
  });

  it("reports broken JSON and non-objects", () => {
    expect(parseSettings("{ theme: dark }").problems[0]).toMatch(
      /^not valid JSON/,
    );
    expect(parseSettings("[]").problems[0]).toMatch(/^expected an object/);
  });
});

describe("fontStack", () => {
  it("quotes the font and adds the fallbacks once", () => {
    expect(fontStack("Fira Code")).toBe(
      '"Fira Code", "JetBrains Mono", "Menlo", monospace',
    );
    expect(fontStack("JetBrains Mono")).toBe(
      '"JetBrains Mono", "Menlo", monospace',
    );
    expect(fontStack('x"; color: red')).toBe(
      '"x\\"; color: red", "JetBrains Mono", "Menlo", monospace',
    );
  });
});
