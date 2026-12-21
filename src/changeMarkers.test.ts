import { describe, expect, it } from "vitest";

import { lineChanges } from "./changeMarkers";

describe("lineChanges", () => {
  it("maps markers to lines, added and modified winning over deletions", () => {
    const changes = lineChanges(
      { added: [1, 2], modified: [4], deletedAfter: [2, 6] },
      10,
    );
    expect([...changes].sort(([a], [b]) => a - b)).toEqual([
      [1, "added"],
      [2, "added"],
      [4, "modified"],
      [6, "deleted"],
    ]);
  });

  it("puts a deletion at the top on line 1 and drops lines past the end", () => {
    const changes = lineChanges(
      { added: [9], modified: [], deletedAfter: [0] },
      3,
    );
    expect([...changes]).toEqual([[1, "deleted"]]);
  });
});
