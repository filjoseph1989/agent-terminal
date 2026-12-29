import { describe, expect, it } from "vitest";

import { fuzzyMatch, rank } from "./fuzzy";

describe("fuzzyMatch", () => {
  it("matches letters in order, ignoring case and spaces", () => {
    expect(fuzzyMatch("rtr", "src/router.ts")?.positions).toEqual([4, 7, 9]);
    expect(fuzzyMatch("new cl", "New Claude session")).not.toBeNull();
    expect(fuzzyMatch("xyz", "src/router.ts")).toBeNull();
    expect(fuzzyMatch("tr", "rt")).toBeNull();
  });

  it("matches everything for an empty query", () => {
    expect(fuzzyMatch("  ", "anything")).toEqual({ score: 0, positions: [] });
  });
});

describe("rank", () => {
  const files = [
    "src-tauri/src/pty.rs",
    "src/PromptLine.ts",
    "docs/prompt-notes/long/path/line.md",
    "README.md",
  ];

  it("puts word starts and file names first", () => {
    const names = rank(files, "pl", (f) => f).map(({ item }) => item);
    expect(names[0]).toBe("src/PromptLine.ts");
    expect(names).not.toContain("README.md");
  });

  it("prefers a run of letters in the file name", () => {
    const [best] = rank(files, "readme", (f) => f);
    expect(best?.item).toBe("README.md");
  });

  it("adds the boost to the score", () => {
    const boosted = rank(
      files,
      "pl",
      (f) => f,
      (f) => (f.endsWith(".md") ? 50 : 0),
    );
    expect(boosted[0]?.item).toBe("docs/prompt-notes/long/path/line.md");
  });

  it("keeps the input order for an empty query", () => {
    expect(rank(files, "", (f) => f).map(({ item }) => item)).toEqual(files);
  });
});
