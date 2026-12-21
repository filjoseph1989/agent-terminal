import { describe, expect, it } from "vitest";

import { parseCwd } from "./shellIntegration";

describe("parseCwd", () => {
  it("decodes the path from a file URL", () => {
    expect(parseCwd("file://mac.local/Users/me/My%20Docs")).toBe(
      "/Users/me/My Docs",
    );
    expect(parseCwd("file:///tmp")).toBe("/tmp");
  });

  it("rejects anything else", () => {
    expect(parseCwd("http://x/y")).toBeNull();
    expect(parseCwd("file://host/bad%zz")).toBeNull();
  });
});
