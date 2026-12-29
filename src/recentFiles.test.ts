import { describe, expect, it } from "vitest";

import { RecentFiles } from "./recentFiles";

function memoryStore(initial: Record<string, string> = {}) {
  const data = new Map(Object.entries(initial));
  return {
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => {
      data.set(key, value);
    },
  };
}

describe("RecentFiles", () => {
  it("keeps the newest first, without duplicates, up to the limit", () => {
    const recent = new RecentFiles(memoryStore(), "recent", 3);
    for (const path of ["/a", "/b", "/a", "/c", "/d"]) recent.add(path);
    expect(recent.list).toEqual(["/d", "/c", "/a"]);
  });

  it("is saved per key and survives a reload", () => {
    const store = memoryStore();
    new RecentFiles(store, "recent:/p").add("/p/x.ts");
    expect(new RecentFiles(store, "recent:/p").list).toEqual(["/p/x.ts"]);
    expect(new RecentFiles(store, "recent:/q").list).toEqual([]);
  });

  it("forgets removed files and ignores bad saved data", () => {
    const recent = new RecentFiles(memoryStore({ r: "not json" }), "r");
    expect(recent.list).toEqual([]);
    recent.add("/a");
    recent.remove("/a");
    expect(recent.list).toEqual([]);
  });
});
