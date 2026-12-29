import { describe, expect, it } from "vitest";

import {
  DEFAULT_SETTINGS,
  DEFAULT_SETTINGS_TEXT,
  fontStack,
  parseSettings,
} from "./settings";

describe("parseSettings", () => {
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
