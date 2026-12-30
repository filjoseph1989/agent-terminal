import { describe, expect, it } from "vitest";

import { LayoutStore, parseLayout, type SavedLayout } from "./savedLayout";

const layout: SavedLayout = {
  columns: [
    { grow: 1, width: 0.5, panes: [{ cwd: "/a", grow: 1 }] },
    {
      grow: 2,
      width: 0.4,
      panes: [
        { cwd: "/b", grow: 1 },
        { cwd: "/c", grow: 3 },
      ],
    },
  ],
  active: 2,
};

function memoryStore(): Pick<Storage, "getItem" | "setItem"> {
  const items = new Map<string, string>();
  return {
    getItem: (key) => items.get(key) ?? null,
    setItem: (key, value) => {
      items.set(key, value);
    },
  };
}

describe("parseLayout", () => {
  it("reads back what was saved", () => {
    expect(parseLayout(JSON.stringify(layout))).toEqual(layout);
  });

  it("gives null for nothing saved or damaged entries", () => {
    expect(parseLayout(null)).toBeNull();
    expect(parseLayout("{not json")).toBeNull();
    expect(parseLayout("[]")).toBeNull();
    expect(parseLayout(JSON.stringify({ columns: [], active: 0 }))).toBeNull();
  });

  it("refuses odd columns and panes", () => {
    const withColumn = (column: unknown) =>
      parseLayout(JSON.stringify({ columns: [column], active: 0 }));
    const pane = { cwd: "/a", grow: 1 };
    expect(withColumn({ grow: 1, width: 0.5, panes: [] })).toBeNull();
    expect(withColumn({ grow: 0, width: 0.5, panes: [pane] })).toBeNull();
    expect(withColumn({ grow: 1, width: 2, panes: [pane] })).toBeNull();
    expect(
      withColumn({ grow: 1, width: 0.5, panes: [{ cwd: "a", grow: 1 }] }),
    ).toBeNull();
    expect(
      withColumn({ grow: 1, width: 0.5, panes: [{ cwd: "/a", grow: -1 }] }),
    ).toBeNull();
  });

  it("falls back to the first pane when the active one is out of range", () => {
    const parsed = parseLayout(JSON.stringify({ ...layout, active: 9 }));
    expect(parsed?.active).toBe(0);
  });

  it("refuses more panes than anyone keeps open", () => {
    const panes = Array.from({ length: 33 }, () => ({ cwd: "/a", grow: 1 }));
    const text = JSON.stringify({
      columns: [{ grow: 1, width: 0.5, panes }],
      active: 0,
    });
    expect(parseLayout(text)).toBeNull();
  });
});

describe("LayoutStore", () => {
  it("saves under its key and loads it back", () => {
    const store = memoryStore();
    new LayoutStore(store, "layout:/x").save(layout);
    expect(new LayoutStore(store, "layout:/x").load()).toEqual(layout);
    expect(new LayoutStore(store, "layout:/y").load()).toBeNull();
  });
});
