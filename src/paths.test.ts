import { describe, expect, it } from "vitest";

import {
  commonPrefix,
  displayPath,
  escapeSpaces,
  lastToken,
  resolvePath,
  shellQuote,
  unescapeSpaces,
} from "./paths";

describe("displayPath", () => {
  it("shortens the home folder", () => {
    expect(displayPath("/Users/me", "/Users/me")).toBe("~");
    expect(displayPath("/Users/me/src", "/Users/me")).toBe("~/src");
    expect(displayPath("/Users/meow", "/Users/me")).toBe("/Users/meow");
  });
});

describe("lastToken", () => {
  it("finds the last word, treating escaped spaces as part of it", () => {
    expect(lastToken("view src/ma")).toEqual({ start: 5, token: "src/ma" });
    expect(lastToken("cat My\\ Fi")).toEqual({ start: 4, token: "My\\ Fi" });
    expect(lastToken("ls ")).toEqual({ start: 3, token: "" });
  });
});

describe("escaping and common prefix", () => {
  it("round-trips spaces", () => {
    expect(escapeSpaces("My File")).toBe("My\\ File");
    expect(unescapeSpaces("My\\ File")).toBe("My File");
  });

  it("finds the shared start", () => {
    expect(commonPrefix(["alpha", "alpine"])).toBe("alp");
    expect(commonPrefix(["x"])).toBe("x");
    expect(commonPrefix([])).toBe("");
  });
});

describe("shellQuote", () => {
  it("leaves safe paths alone and quotes the rest", () => {
    expect(shellQuote("src/main.ts")).toBe("src/main.ts");
    expect(shellQuote("My Folder")).toBe("'My Folder'");
    expect(shellQuote("it's")).toBe("'it'\\''s'");
    expect(shellQuote("$(rm -rf ~)")).toBe("'$(rm -rf ~)'");
  });
});

describe("resolvePath", () => {
  it("joins and removes . and .. lexically", () => {
    expect(resolvePath("/a/b", "c.png")).toBe("/a/b/c.png");
    expect(resolvePath("/a/b", "./x/../c.png")).toBe("/a/b/c.png");
    expect(resolvePath("/a/b", "../../../c")).toBe("/c");
    expect(resolvePath("/a/b", "/etc//hosts")).toBe("/etc/hosts");
  });
});
