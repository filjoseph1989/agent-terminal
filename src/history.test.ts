import { describe, expect, it } from "vitest";

import { History } from "./history";

function memoryStore(initial: Record<string, string> = {}) {
  const data = new Map(Object.entries(initial));
  return {
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => void data.set(key, value),
    data,
  };
}

describe("History", () => {
  it("walks back and forward, restoring the draft", () => {
    const history = new History(memoryStore(), "h");
    history.add("one");
    history.add("two");
    expect(history.previous("dra")).toBe("two");
    expect(history.previous("two")).toBe("one");
    expect(history.previous("one")).toBeUndefined();
    expect(history.next()).toBe("two");
    expect(history.next()).toBe("dra");
    expect(history.next()).toBeUndefined();
  });

  it("skips blanks and repeats, and keeps only the newest entries", () => {
    const store = memoryStore();
    const history = new History(store, "h", 2);
    for (const line of ["a", "  ", "b", "b", "c"]) history.add(line);
    expect(JSON.parse(store.data.get("h") ?? "")).toEqual(["b", "c"]);
  });

  it("loads saved entries and survives corrupt data", () => {
    expect(new History(memoryStore({ h: '["x"]' }), "h").previous("")).toBe(
      "x",
    );
    expect(
      new History(memoryStore({ h: "{nope" }), "h").previous(""),
    ).toBeUndefined();
  });
});
