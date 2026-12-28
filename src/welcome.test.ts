import { describe, expect, it } from "vitest";

import { greeting, welcome } from "./welcome";

// eslint-disable-next-line no-control-regex
const plain = (text: string): string => text.replace(/\x1b\[[\d;]*m/g, "");

describe("greeting", () => {
  it("follows the time of day", () => {
    expect(greeting(5)).toBe("Good morning");
    expect(greeting(11)).toBe("Good morning");
    expect(greeting(12)).toBe("Good afternoon");
    expect(greeting(17)).toBe("Good afternoon");
    expect(greeting(18)).toBe("Good evening");
    expect(greeting(0)).toBe("Good evening");
    expect(greeting(4)).toBe("Good evening");
  });
});

describe("welcome", () => {
  it("shows the name, version, greeting and aligned tips", () => {
    const lines = plain(welcome("0.1.0", 9)).split("\r\n");
    expect(lines[1]).toBe("  ◆ Agent Terminal 0.1.0");
    expect(lines[2]).toContain("Good morning.");
    // Tips are the indented lines after the blank one; descriptions share a column.
    const tips = lines.slice(4).filter(Boolean);
    expect(tips.map((t) => t.trim().split(/\s{2,}/)[0])).toEqual([
      "ls · diff",
      "edit <file>",
      "?question",
      "!command",
      "⌘J",
    ]);
    const columns = tips.map((t) => t.search(/\S+(?: \S+)*$/));
    expect(new Set(columns).size).toBe(1);
  });
});
