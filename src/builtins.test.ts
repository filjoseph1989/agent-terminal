import { describe, expect, it, vi } from "vitest";

import { parseView, runBuiltin, type BuiltinContext } from "./builtins";

describe("parseView", () => {
  it("reads a path and an optional line", () => {
    expect(parseView("config.py")).toEqual({ path: "config.py", force: false });
    expect(parseView("src/main.ts:42")).toEqual({
      path: "src/main.ts",
      line: 42,
      force: false,
    });
  });

  it("accepts -f and paths with spaces", () => {
    expect(parseView("-f /etc/hosts")).toEqual({
      path: "/etc/hosts",
      force: true,
    });
    expect(parseView("My\\ Notes.md")).toEqual({
      path: "My Notes.md",
      force: false,
    });
    expect(parseView("My Notes.md:3")).toEqual({
      path: "My Notes.md",
      line: 3,
      force: false,
    });
  });

  it("needs a path", () => {
    expect(parseView("")).toBeNull();
    expect(parseView("-f")).toBeNull();
  });
});

describe("runBuiltin", () => {
  const context = () => {
    const ctx = {
      clearScreen: vi.fn(),
      getMode: vi.fn(() => "auto" as const),
      setMode: vi.fn(),
      openFile: vi.fn(),
      closeFile: vi.fn(),
      listFiles: vi.fn(),
      listChanges: vi.fn(),
      restartAgent: vi.fn(),
      runShell: vi.fn(),
      notify: vi.fn(),
    } satisfies BuiltinContext;
    return ctx;
  };

  it("opens files read-only with view and editable with edit", () => {
    const ctx = context();
    runBuiltin("view a.ts:3", ctx);
    runBuiltin("edit a.ts", ctx);
    expect(ctx.openFile.mock.calls).toEqual([
      [{ path: "a.ts", line: 3, force: false, editable: false }],
      [{ path: "a.ts", force: false, editable: true }],
    ]);
  });

  it("shows the right usage when the path is missing", () => {
    const ctx = context();
    runBuiltin("edit", ctx);
    expect(ctx.notify).toHaveBeenCalledWith(
      "Usage: edit [-f] <file>[:line]",
      "error",
    );
  });
});
