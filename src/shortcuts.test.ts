import { describe, expect, it } from "vitest";

import {
  actionFor,
  DEFAULT_KEYBINDINGS,
  formatShortcut,
  keymap,
  matches,
  parseShortcut,
  type Shortcut,
} from "./shortcuts";

function key(
  init: Partial<
    Pick<
      KeyboardEvent,
      "key" | "code" | "metaKey" | "ctrlKey" | "altKey" | "shiftKey"
    >
  >,
): KeyboardEvent {
  return {
    key: "",
    code: "",
    metaKey: false,
    ctrlKey: false,
    altKey: false,
    shiftKey: false,
    ...init,
  } as KeyboardEvent;
}

const parsed = (text: string) => parseShortcut(text) as Shortcut;

describe("parseShortcut", () => {
  it("reads modifiers in any order and case", () => {
    expect(parseShortcut("Shift + CMD + D")).toEqual({
      cmd: true,
      ctrl: false,
      alt: false,
      shift: true,
      key: "d",
    });
    expect(parseShortcut("ctrl+opt+left")?.alt).toBe(true);
  });

  it("needs ⌘ or Ctrl and a known key", () => {
    expect(parseShortcut("d")).toBeNull();
    expect(parseShortcut("alt+shift+d")).toBeNull();
    expect(parseShortcut("cmd+")).toBeNull();
    expect(parseShortcut("cmd++")).toBeNull();
    expect(parseShortcut("cmd+f13")).toBeNull();
    expect(parseShortcut("cmd+hyper+d")).toBeNull();
    expect(parseShortcut("cmd+cmd+d")).toBeNull();
  });

  it("parses every default", () => {
    for (const text of Object.values(DEFAULT_KEYBINDINGS))
      expect(parseShortcut(text)).not.toBeNull();
  });
});

describe("matches", () => {
  it("needs exactly the same modifiers", () => {
    const split = parsed("cmd+d");
    expect(matches(split, key({ key: "d", code: "KeyD", metaKey: true }))).toBe(
      true,
    );
    expect(
      matches(
        split,
        key({ key: "D", code: "KeyD", metaKey: true, shiftKey: true }),
      ),
    ).toBe(false);
  });

  it("finds the key by position when ⌥ changes the character", () => {
    const shortcut = parsed("cmd+alt+k");
    expect(
      matches(
        shortcut,
        key({ key: "˚", code: "KeyK", metaKey: true, altKey: true }),
      ),
    ).toBe(true);
  });

  it("matches named keys and punctuation", () => {
    expect(
      matches(
        parsed("ctrl+space"),
        key({ key: " ", code: "Space", ctrlKey: true }),
      ),
    ).toBe(true);
    expect(
      matches(parsed("cmd+,"), key({ key: ",", code: "Comma", metaKey: true })),
    ).toBe(true);
  });
});

describe("formatShortcut", () => {
  it("shows macOS symbols in the usual order", () => {
    expect(formatShortcut(parsed("shift+cmd+d"))).toBe("⇧⌘D");
    expect(formatShortcut(parsed("cmd+alt+left"))).toBe("⌥⌘←");
    expect(formatShortcut(parsed("ctrl+space"))).toBe("⌃Space");
  });
});

describe("actionFor", () => {
  it("finds the bound action, or none", () => {
    const map = keymap({ ...DEFAULT_KEYBINDINGS, splitRight: "cmd+e" });
    const cmd = (k: string, code: string) =>
      key({ key: k, code, metaKey: true });
    expect(actionFor(map, cmd("e", "KeyE"))).toBe("splitRight");
    expect(actionFor(map, cmd("d", "KeyD"))).toBeNull();
    expect(actionFor(map, cmd("j", "KeyJ"))).toBe("toggleClaude");
  });
});
