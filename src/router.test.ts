import { describe, expect, it } from "vitest";

import { route, type Mode } from "./router";

const commands = new Set(["git", "ls", "cd", "make", "export"]);
const at = (input: string, mode: Mode = "auto") =>
  route(input, { mode, isShellCommand: (word) => commands.has(word) });

describe("route", () => {
  it("sends known commands to the shell", () => {
    expect(at("git status")).toEqual({ kind: "shell", text: "git status" });
    expect(at("  cd ..  ")).toEqual({ kind: "shell", text: "cd .." });
  });

  it("strips `!` and always uses the shell", () => {
    expect(at("!foo")).toEqual({ kind: "shell", text: "foo" });
    expect(at("! fix the bug", "agent")).toEqual({
      kind: "shell",
      text: "fix the bug",
    });
  });

  it("recognizes built-ins", () => {
    expect(at("view a.py")).toEqual({ kind: "builtin", text: "view a.py" });
    expect(at("clear", "shell")).toEqual({ kind: "builtin", text: "clear" });
  });

  it("sends plain English to the agent", () => {
    expect(at("fix the bug")).toEqual({ kind: "agent", text: "fix the bug" });
  });

  it("strips `?` and `@claude` and always uses the agent", () => {
    expect(at("?ls is slow")).toEqual({ kind: "agent", text: "ls is slow" });
    expect(at("@claude make it faster")).toEqual({
      kind: "agent",
      text: "make it faster",
    });
    expect(at("? view the logs", "shell")).toEqual({
      kind: "agent",
      text: "view the logs",
    });
  });

  it("treats paths and env assignments as shell", () => {
    expect(at("./build.sh")).toMatchObject({ kind: "shell" });
    expect(at("/usr/bin/env node")).toMatchObject({ kind: "shell" });
    expect(at("~/bin/thing")).toMatchObject({ kind: "shell" });
    expect(at("FOO=1 something")).toMatchObject({ kind: "shell" });
  });

  it("follows a locked mode", () => {
    expect(at("make the button blue", "agent")).toMatchObject({
      kind: "agent",
    });
    expect(at("fix the bug", "shell")).toMatchObject({ kind: "shell" });
  });

  it("ignores empty input", () => {
    expect(at("   ")).toBeNull();
  });
});

describe("ls", () => {
  const ctx = { mode: "auto" as const, isShellCommand: () => true };
  it("uses the app's list for plain listings and the real ls otherwise", () => {
    expect(route("ls -la", ctx)?.kind).toBe("builtin");
    expect(route("ls src", ctx)?.kind).toBe("builtin");
    expect(route("ls -t", ctx)?.kind).toBe("shell");
    expect(route("ls | wc -l", ctx)?.kind).toBe("shell");
    expect(route("lsof -i", ctx)?.kind).toBe("shell");
    expect(route("!ls -la", ctx)?.kind).toBe("shell");
  });
});
