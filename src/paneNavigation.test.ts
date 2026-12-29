import { describe, expect, it } from "vitest";

import { neighbor, type Box } from "./paneNavigation";

const box = (
  left: number,
  top: number,
  right: number,
  bottom: number,
): Box => ({
  left,
  top,
  right,
  bottom,
});

describe("neighbor", () => {
  // ┌───┬───┐
  // │ 0 │ 1 │
  // │   ├───┤
  // │   │ 2 │
  // └───┴───┘
  const boxes = [
    box(0, 0, 100, 200),
    box(104, 0, 200, 98),
    box(104, 102, 200, 200),
  ];

  it("moves sideways to the closest pane that shares the edge", () => {
    expect(neighbor(boxes, 0, "right")).toBe(1);
    expect(neighbor(boxes, 1, "left")).toBe(0);
    expect(neighbor(boxes, 2, "left")).toBe(0);
  });

  it("moves up and down within a column", () => {
    expect(neighbor(boxes, 1, "down")).toBe(2);
    expect(neighbor(boxes, 2, "up")).toBe(1);
  });

  it("returns null at the window's edge", () => {
    expect(neighbor(boxes, 0, "left")).toBeNull();
    expect(neighbor(boxes, 0, "up")).toBeNull();
    expect(neighbor(boxes, 1, "right")).toBeNull();
  });

  it("prefers the pane sharing more of the edge when equally close", () => {
    const rows = [
      box(0, 0, 100, 100),
      box(104, -50, 200, 10),
      box(104, 14, 200, 100),
    ];
    expect(neighbor(rows, 0, "right")).toBe(2);
  });

  it("handles a missing start", () => {
    expect(neighbor(boxes, 5, "right")).toBeNull();
  });
});
