import { describe, expect, it } from "vitest";

import { DEFAULT_FONT_SIZE, nextFontSize } from "./fontSize";

describe("nextFontSize", () => {
  it("steps up, down and back to the default", () => {
    expect(nextFontSize(13, "=")).toBe(14);
    expect(nextFontSize(13, "+")).toBe(14);
    expect(nextFontSize(13, "-")).toBe(12);
    expect(nextFontSize(20, "0")).toBe(DEFAULT_FONT_SIZE);
    expect(nextFontSize(20, "0", 16)).toBe(16);
  });

  it("stays within limits and ignores other keys", () => {
    expect(nextFontSize(9, "-")).toBe(9);
    expect(nextFontSize(28, "=")).toBe(28);
    expect(nextFontSize(13, "j")).toBeNull();
  });
});
