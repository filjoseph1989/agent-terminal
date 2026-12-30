import { describe, expect, it } from "vitest";

import { bundledIcons, iconName, iconUrl, toLatte } from "./fileIcons";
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
    const bundled = new Set(Object.keys(bundledIcons()));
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

describe("light theme icons", () => {
  const colors = (svg: string) =>
    new Set((svg.match(/#[0-9a-f]{6}\b/gi) ?? []).map((c) => c.toLowerCase()));

  it("recolours every icon colour to its light counterpart", () => {
    for (const [name, svg] of Object.entries(bundledIcons())) {
      const dark = colors(svg);
      const light = colors(toLatte(svg));
      for (const color of dark)
        expect(light.has(color), `${name} keeps ${color}`).toBe(false);
    }
  });

  it("makes the plain folder icon dark enough for a white background", () => {
    const folder = bundledIcons()._folder ?? "";
    expect(toLatte(folder)).toContain("#4c4f69");
    expect(toLatte(folder)).not.toContain("#cdd6f4");
  });

  it("gives each theme its own icon URL", () => {
    const folder: DirEntry = {
      name: "photos",
      path: "/p/photos",
      kind: "dir",
      symlink: false,
    };
    const dark = iconUrl(folder, "dark");
    const light = iconUrl(folder, "light");
    expect(dark).toMatch(/^data:image\/svg\+xml/);
    expect(light).not.toBe(dark);
    expect(decodeURIComponent(light ?? "")).toContain("#4c4f69");
  });
});
