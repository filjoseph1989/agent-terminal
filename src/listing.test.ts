import { describe, expect, it } from "vitest";

import type { DirEntry } from "./ipc";
import { cellWidth, label, parseLs, safeName, sortEntries } from "./listing";

const entry = (name: string, extra: Partial<DirEntry> = {}): DirEntry => ({
  name,
  path: `/p/${name}`,
  kind: "file",
  symlink: false,
  ...extra,
});

describe("parseLs", () => {
  it("accepts format flags and paths", () => {
    expect(parseLs("")).toEqual({ targets: [] });
    expect(parseLs("-lah")).toEqual({ targets: [] });
    expect(parseLs("-l src ~/Fil")).toEqual({ targets: ["src", "~/Fil"] });
    expect(parseLs("My\\ Folder")).toEqual({ targets: ["My Folder"] });
    expect(parseLs("-- -weird")).toEqual({ targets: ["-weird"] });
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
    expect(label(entry("src", { kind: "dir" }))).toBe("src/");
    expect(safeName("evil\u001b]0;x\u0007")).toBe("evil?]0;x?");
  });

  it("puts .. first, then sorts case-insensitively with numbers in order", () => {
    const names = sortEntries(
      ["b", "A", "file10", "..", ".env", "file2"].map((n) => entry(n)),
    ).map((e) => e.name);
    expect(names).toEqual(["..", ".env", "A", "b", "file2", "file10"]);
  });

  it("counts wide characters as two cells", () => {
    expect(cellWidth("abc")).toBe(3);
    expect(cellWidth("日本")).toBe(4);
  });
});
