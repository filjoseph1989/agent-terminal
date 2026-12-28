import { describe, expect, it } from "vitest";

import { bundledIcons, iconName } from "./fileIcons";
import type { DirEntry } from "./ipc";

const entry = (name: string, extra: Partial<DirEntry> = {}): DirEntry => ({
  name,
  path: `/p/${name}`,
  kind: "file",
  symlink: false,
  ...extra,
});
const dir = (name: string, extra: Partial<DirEntry> = {}): DirEntry =>
  entry(name, { kind: "dir", ...extra });

describe("iconName", () => {
  it("picks folder icons by name, with a generic fallback", () => {
    expect(iconName(dir(".."))).toBe("_folder_open");
    expect(iconName(dir("src"))).toBe("folder_src");
    expect(iconName(dir("node_modules"))).toBe("folder_node");
    expect(iconName(dir(".GIT"))).toBe("folder_git");
    expect(iconName(dir("photos"))).toBe("_folder");
    expect(iconName(dir("linked", { symlink: true }))).toBe("folder_symlink");
  });

  it("picks file icons by name, then compound and plain extensions", () => {
    expect(iconName(entry("package.json"))).toBe("package-json");
    expect(iconName(entry("README.md"))).toBe("readme");
    expect(iconName(entry(".env.local"))).toBe("env");
    expect(iconName(entry("vite.config.ts"))).toBe("vite");
    expect(iconName(entry("types.d.ts"))).toBe("typescript-def");
    expect(iconName(entry("App.test.ts"))).toBe("typescript-test");
    expect(iconName(entry("main.ts"))).toBe("typescript");
    expect(iconName(entry("plan.md"))).toBe("markdown");
    expect(iconName(entry("Screenshot.PNG"))).toBe("image");
    expect(iconName(entry("archive.tar.gz"))).toBe("zip");
  });

  it("falls back for unknown, hidden, executable and linked files", () => {
    expect(iconName(entry("notes"))).toBe("_file");
    expect(iconName(entry(".bashrc"))).toBe("_file");
    expect(iconName(entry("run", { kind: "executable" }))).toBe("bash");
    expect(iconName(entry("link", { symlink: true }))).toBe("symlink");
  });

  it("only names icons that are bundled", () => {
    const bundled = new Set(bundledIcons());
    const samples = [
      ...[
        "..",
        "src",
        "app",
        "docs",
        ".github",
        ".vscode",
        "dist",
        "public",
        "tests",
        "scripts",
        "assets",
        "images",
        "components",
        "lib",
        "config",
        "src-tauri",
        "api",
        "utils",
        "styles",
        ".cargo",
        "types",
        "tmp",
        "packages",
        "server",
        "db",
        "other",
      ].map((n) => dir(n)),
      ...[
        "package.json",
        "pnpm-lock.yaml",
        "package-lock.json",
        ".npmrc",
        "Cargo.toml",
        "Cargo.lock",
        "Makefile",
        "Dockerfile",
        "compose.yml",
        ".gitignore",
        ".editorconfig",
        ".prettierignore",
        "tauri.conf.json",
        "LICENSE",
        "CHANGELOG.md",
        ".prettierrc",
        "eslint.config.js",
        "vitest.config.ts",
        "tsconfig.json",
        "a.mdx",
        "a.tsx",
        "a.js",
        "a.jsx",
        "a.py",
        "a.pyc",
        "a.rs",
        "a.go",
        "a.rb",
        "a.php",
        "a.java",
        "a.kt",
        "a.swift",
        "a.c",
        "a.h",
        "a.cpp",
        "a.hpp",
        "a.cs",
        "a.dart",
        "a.lua",
        "a.vue",
        "a.html",
        "a.css",
        "a.scss",
        "a.json",
        "a.yml",
        "a.toml",
        "a.xml",
        "a.csv",
        "a.txt",
        "a.log",
        "a.pdf",
        "a.svg",
        "a.mp4",
        "a.mp3",
        "a.woff2",
        "a.lock",
        "a.sh",
        "a.sql",
        "a.exe",
        "a.dylib",
      ].map((n) => entry(n)),
    ];
    for (const sample of samples) expect(bundled).toContain(iconName(sample));
    expect(bundled).toContain("_file");
  });
});
