import { describe, expect, it } from "vitest";

import { parseView } from "./builtins";

describe("parseView", () => {
  it("reads a path and an optional line", () => {
    expect(parseView("config.py")).toEqual({ path: "config.py", force: false });
    expect(parseView("src/main.ts:42")).toEqual({
      path: "src/main.ts",
      line: 42,
      force: false,
    });
  });

  it("accepts -f and paths with spaces", () => {
    expect(parseView("-f /etc/hosts")).toEqual({
      path: "/etc/hosts",
      force: true,
    });
    expect(parseView("My\\ Notes.md")).toEqual({
      path: "My Notes.md",
      force: false,
    });
    expect(parseView("My Notes.md:3")).toEqual({
      path: "My Notes.md",
      line: 3,
      force: false,
    });
  });

  it("needs a path", () => {
    expect(parseView("")).toBeNull();
    expect(parseView("-f")).toBeNull();
  });
});
