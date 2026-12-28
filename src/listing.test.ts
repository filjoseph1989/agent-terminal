import { describe, expect, it } from "vitest";

import type { DirEntry } from "./ipc";
import {
  cellWidth,
  countEntries,
  entryType,
  isHidden,
  label,
  parseLs,
  safeName,
  sortEntries,
} from "./listing";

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

  it("puts .. first, then folders, then files, hidden ones last in each", () => {
    const names = sortEntries([
      ...["b", "A", "file10", "..", ".env", "file2"].map((n) => entry(n)),
      entry("src", { kind: "dir" }),
      entry(".git", { kind: "dir" }),
      entry("App", { kind: "dir" }),
    ]).map((e) => e.name);
    expect(names).toEqual([
      "..",
      "App",
      "src",
      ".git",
      "A",
      "b",
      "file2",
      "file10",
      ".env",
    ]);
  });

  it("types entries for their icon", () => {
    const type = (name: string, extra: Partial<DirEntry> = {}): string =>
      entryType(entry(name, extra));
    expect(type("..", { kind: "dir" })).toBe("parent");
    expect(type("src", { kind: "dir" })).toBe("dir");
    expect(type("link.md", { symlink: true })).toBe("symlink");
    expect(type("Screenshot.PNG")).toBe("image");
    expect(type("README.md")).toBe("doc");
    expect(type("main.rs")).toBe("code");
    expect(type("pnpm-lock.yaml")).toBe("config");
    expect(type("Makefile")).toBe("config");
    expect(type(".env.local")).toBe("config");
    expect(type("build.zip")).toBe("archive");
    expect(type("run", { kind: "executable" })).toBe("executable");
    expect(type("deploy.sh", { kind: "executable" })).toBe("code");
    expect(type("socket", { kind: "other" })).toBe("other");
    expect(type(".bashrc")).toBe("file");
    expect(type("notes")).toBe("file");
  });

  it("counts folders and files, leaving out ..", () => {
    expect(
      countEntries([
        entry("..", { kind: "dir" }),
        entry("src", { kind: "dir" }),
        entry("a.md"),
        entry("b.md"),
      ]),
    ).toBe("1 folder, 2 files");
    expect(countEntries([])).toBe("0 folders, 0 files");
  });

  it("treats dot files as hidden, but not ..", () => {
    expect(isHidden(entry(".git"))).toBe(true);
    expect(isHidden(entry(".."))).toBe(false);
    expect(isHidden(entry("a.txt"))).toBe(false);
  });

  it("counts wide characters as two cells", () => {
    expect(cellWidth("abc")).toBe(3);
    expect(cellWidth("日本")).toBe(4);
  });
});
