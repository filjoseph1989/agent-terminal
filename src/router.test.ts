import { describe, expect, it } from "vitest";

import { isPlainCd, looksLikeEnglish, route, type Mode } from "./router";

const commands = new Set([
  "git",
  "ls",
  "cd",
  "make",
  "export",
  "open",
  "npm",
  "echo",
  "yes",
]);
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

  it("sends a bare `yes` to the agent as an answer, not to the endless command", () => {
    expect(at("yes")).toEqual({ kind: "agent", text: "yes" });
    expect(at("yes please")).toEqual({ kind: "agent", text: "yes please" });
    expect(at("yes | rm -i a b")).toEqual({
      kind: "shell",
      text: "yes | rm -i a b",
    });
    expect(at("!yes")).toEqual({ kind: "shell", text: "yes" });
    expect(at("yes", "shell")).toEqual({ kind: "shell", text: "yes" });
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

describe("English that starts with a command name", () => {
  it("goes to the agent", () => {
    expect(at("open a pull request of this changes")).toEqual({
      kind: "agent",
      text: "open a pull request of this changes",
    });
    expect(at("make the button blue")?.kind).toBe("agent");
    expect(at("git why did the build fail?")?.kind).toBe("agent");
  });

  it("leaves real commands to the shell", () => {
    for (const line of [
      "git status",
      "open .",
      "open README.md",
      "npm run test",
      "make all install",
      'git commit -m "fix the bug"',
      "git log --oneline -5",
      "open ~/Desktop/the file",
      "echo $HOME is my home",
      "ls -la | grep the",
    ])
      expect(at(line)?.kind, line).not.toBe("agent");
  });
});

describe("looksLikeEnglish", () => {
  it("needs three words, no shell syntax and an everyday word or a question", () => {
    expect(looksLikeEnglish("open a pull request")).toBe(true);
    expect(looksLikeEnglish("open settings")).toBe(false);
    expect(looksLikeEnglish("git push origin main")).toBe(false);
    expect(looksLikeEnglish("git push origin main?")).toBe(true);
    expect(looksLikeEnglish("make it faster, please.")).toBe(true);
    expect(looksLikeEnglish("cd ../the folder")).toBe(false);
  });
});

describe("isPlainCd", () => {
  it("accepts lines that only change folder", () => {
    for (const line of [
      "cd",
      "cd ..",
      "cd -",
      " cd src ",
      'cd "my dir"',
      "cd -- /tmp",
      "cd $HOME",
    ])
      expect(isPlainCd(line), line).toBe(true);
  });

  it("rejects chained, redirected or other commands", () => {
    for (const line of [
      "cd x && make",
      "cd x; ls -la",
      "cd x | cat",
      "cd $(pwd)",
      "cdk deploy",
      "ls",
    ])
      expect(isPlainCd(line), line).toBe(false);
  });
});
