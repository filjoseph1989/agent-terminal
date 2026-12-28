import { describe, expect, it } from "vitest";

import { linkTarget, MARKDOWN_FILE, slug } from "./markdown";

describe("linkTarget", () => {
  const dir = "/Users/me/notes";

  it("sends web and mail links to the browser", () => {
    expect(linkTarget("https://example.com/a", dir)).toEqual({
      kind: "web",
      url: "https://example.com/a",
    });
    expect(linkTarget("mailto:a@b.c", dir)?.kind).toBe("web");
  });

  it("resolves file links against the Markdown file's folder", () => {
    expect(linkTarget("image.png", dir)).toEqual({
      kind: "file",
      path: "/Users/me/notes/image.png",
    });
    expect(linkTarget("../docs/My%20Plan.md#goals", dir)).toEqual({
      kind: "file",
      path: "/Users/me/docs/My Plan.md",
    });
    expect(linkTarget("/etc/hosts", dir)).toEqual({
      kind: "file",
      path: "/etc/hosts",
    });
  });

  it("keeps in-page anchors and drops other schemes", () => {
    expect(linkTarget("#steps-to-reproduce", dir)).toEqual({
      kind: "anchor",
      id: "steps-to-reproduce",
    });
    expect(linkTarget("javascript:alert(1)", dir)).toBeNull();
    expect(linkTarget("%zz", dir)).toBeNull();
    expect(linkTarget("", dir)).toBeNull();
  });
});

describe("slug", () => {
  it("makes GitHub-style heading anchors", () => {
    expect(slug("Steps to reproduce")).toBe("steps-to-reproduce");
    expect(slug(" Records & references ")).toBe("records--references");
    expect(slug("Café v2.0")).toBe("café-v20");
  });
});

describe("MARKDOWN_FILE", () => {
  it("matches Markdown extensions only", () => {
    expect(MARKDOWN_FILE.test("README.md")).toBe(true);
    expect(MARKDOWN_FILE.test("notes.MARKDOWN")).toBe(true);
    expect(MARKDOWN_FILE.test("page.mdx")).toBe(true);
    expect(MARKDOWN_FILE.test("main.ts")).toBe(false);
  });
});
