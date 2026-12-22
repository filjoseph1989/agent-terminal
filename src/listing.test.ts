import { describe, expect, it } from "vitest";

import type { DirEntry } from "./ipc";
import {
  cellWidth,
  label,
  layout,
  parseLs,
  safeName,
  sortEntries,
} from "./listing";

const file = (name: string, kind: DirEntry["kind"] = "file"): DirEntry => ({
  name,
  path: `/p/${name}`,
  kind,
  symlink: false,
});

describe("parseLs", () => {
  it("accepts format flags, -a and paths", () => {
    expect(parseLs("")).toEqual({ targets: [], all: false });
    expect(parseLs("-la")).toEqual({ targets: [], all: true });
    expect(parseLs("-l src ~/Fil")).toEqual({
      targets: ["src", "~/Fil"],
      all: false,
    });
    expect(parseLs("My\\ Folder")).toEqual({
      targets: ["My Folder"],
      all: false,
    });
    expect(parseLs("-- -weird")).toEqual({ targets: ["-weird"], all: false });
  });

  it("leaves anything else to the real ls", () => {
    for (const args of [
      "-lt",
      "-R",
      "--color",
      "*.ts",
      "| wc -l",
      "> out",
      "'a b'",
      "$HOME",
    ]) {
      expect(parseLs(args), args).toBeNull();
    }
  });
});

describe("names", () => {
  it("marks folders and neutralizes control characters", () => {
    expect(label(file("src", "dir"))).toBe("src/");
    expect(safeName("evil\u001b]0;x\u0007")).toBe("evil?]0;x?");
  });

  it("sorts case-insensitively with numbers in order", () => {
    const names = sortEntries([
      file("b"),
      file("A"),
      file("file10"),
      file("file2"),
    ]).map((e) => e.name);
    expect(names).toEqual(["A", "b", "file2", "file10"]);
  });

  it("counts wide characters as two cells", () => {
    expect(cellWidth("abc")).toBe(3);
    expect(cellWidth("日本")).toBe(4);
  });
});

describe("layout", () => {
  it("fills columns top to bottom and fits the width", () => {
    const entries = ["a", "b", "c", "d", "e"].map((n) => file(n));
    // Each column is 1 + 2 cells wide; 7 cells fit 3 columns → 2 rows.
    const rows = layout(entries, 7);
    expect(
      rows.map((row) => row.map((cell) => `${cell.text}@${cell.column}`)),
    ).toEqual([
      ["a@0", "c@3", "e@6"],
      ["b@0", "d@3"],
    ]);
  });

  it("uses one column when names are wider than the terminal", () => {
    const rows = layout([file("a-very-long-name"), file("b")], 5);
    expect(rows).toHaveLength(2);
  });
});
