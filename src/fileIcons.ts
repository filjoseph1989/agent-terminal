// Catppuccin (Mocha) file icons for the `ls` list, from github.com/catppuccin/vscode-icons
// (MIT, see src/icons/catppuccin/LICENSE). Only the icons named below are bundled.
import type { DirEntry } from "./ipc";

/** Icon file URLs by name, e.g. `typescript` → `/assets/typescript-….svg`. */
const ICON_URLS: Readonly<Record<string, string>> = Object.fromEntries(
  Object.entries(
    import.meta.glob<string>("./icons/catppuccin/*.svg", {
      eager: true,
      query: "?url",
      import: "default",
    }),
  ).map(([path, url]) => [path.slice(path.lastIndexOf("/") + 1, -4), url]),
);

/** Folders with their own icon, by lower-case name. */
const FOLDERS: Readonly<Record<string, string>> = {
  src: "folder_src",
  app: "folder_app",
  docs: "folder_docs",
  doc: "folder_docs",
  ".git": "folder_git",
  ".github": "folder_github",
  ".vscode": "folder_vscode",
  node_modules: "folder_node",
  dist: "folder_dist",
  build: "folder_dist",
  out: "folder_dist",
  target: "folder_dist",
  public: "folder_public",
  test: "folder_tests",
  tests: "folder_tests",
  __tests__: "folder_tests",
  scripts: "folder_scripts",
  bin: "folder_scripts",
  assets: "folder_assets",
  images: "folder_images",
  img: "folder_images",
  icons: "folder_images",
  components: "folder_components",
  lib: "folder_lib",
  config: "folder_config",
  "src-tauri": "folder_tauri",
  api: "folder_api",
  utils: "folder_utils",
  styles: "folder_styles",
  ".cargo": "folder_cargo",
  types: "folder_types",
  tmp: "folder_temp",
  temp: "folder_temp",
  __pycache__: "folder_temp",
  packages: "folder_packages",
  server: "folder_server",
  database: "folder_database",
  db: "folder_database",
};

/** Files with their own icon, by lower-case name. */
const FILE_NAMES: Readonly<Record<string, string>> = {
  "package.json": "package-json",
  "pnpm-lock.yaml": "pnpm-lock",
  "pnpm-workspace.yaml": "pnpm-lock",
  "package-lock.json": "npm-lock",
  ".npmrc": "npm",
  "cargo.toml": "cargo",
  "cargo.lock": "cargo-lock",
  makefile: "makefile",
  dockerfile: "docker",
  "docker-compose.yml": "docker-compose",
  "docker-compose.yaml": "docker-compose",
  "compose.yml": "docker-compose",
  ".gitignore": "git",
  ".gitattributes": "git",
  ".gitmodules": "git",
  ".editorconfig": "editorconfig",
  ".prettierignore": "prettier-ignore",
  "tauri.conf.json": "tauri",
};

/** Files whose name starts with one of these (`README.md`, `.env.local`, …). */
const FILE_PREFIXES: readonly (readonly [string, string])[] = [
  ["readme", "readme"],
  ["license", "license"],
  ["licence", "license"],
  ["changelog", "changelog"],
  [".env", "env"],
  [".prettierrc", "prettier"],
  ["prettier.config.", "prettier"],
  ["eslint.config.", "eslint"],
  [".eslintrc", "eslint"],
  ["vite.config.", "vite"],
  ["vitest.config.", "vitest"],
  ["tsconfig", "typescript-config"],
];

/** Compound extensions, checked before the last one alone. */
const DOUBLE_EXTENSIONS: Readonly<Record<string, string>> = {
  "d.ts": "typescript-def",
  "test.ts": "typescript-test",
  "spec.ts": "typescript-test",
  "test.tsx": "typescript-test",
};

const EXTENSIONS: Record<string, string> = {};
for (const [icon, extensions] of [
  ["markdown", "md markdown"],
  ["markdown-mdx", "mdx"],
  ["typescript", "ts mts cts"],
  ["typescript-react", "tsx"],
  ["javascript", "js mjs cjs"],
  ["javascript-react", "jsx"],
  ["python", "py pyi"],
  ["python-compiled", "pyc"],
  ["rust", "rs"],
  ["go", "go"],
  ["ruby", "rb"],
  ["php", "php"],
  ["java", "java"],
  ["kotlin", "kt kts"],
  ["swift", "swift"],
  ["c", "c"],
  ["c-header", "h"],
  ["cpp", "cpp cc cxx"],
  ["cpp-header", "hpp hh"],
  ["csharp", "cs"],
  ["dart", "dart"],
  ["lua", "lua"],
  ["vue", "vue"],
  ["html", "html htm"],
  ["css", "css"],
  ["sass", "scss sass"],
  ["json", "json jsonc json5"],
  ["yaml", "yaml yml"],
  ["toml", "toml"],
  ["xml", "xml plist"],
  ["csv", "csv tsv"],
  ["text", "txt"],
  ["log", "log"],
  ["pdf", "pdf"],
  ["svg", "svg"],
  ["image", "png jpg jpeg gif webp ico bmp heic avif tiff"],
  ["video", "mp4 mov webm mkv avi"],
  ["audio", "mp3 wav flac m4a ogg"],
  ["font", "ttf otf woff woff2"],
  ["zip", "zip tar gz tgz bz2 xz 7z rar dmg"],
  ["lock", "lock"],
  ["bash", "sh zsh bash fish"],
  ["database", "sql db sqlite sqlite3"],
  ["exe", "exe"],
  ["binary", "bin o so dylib"],
] as const) {
  for (const ext of extensions.split(" ")) EXTENSIONS[ext] = icon;
}

/** The Catppuccin icon name for `entry`, e.g. `folder_src`, `typescript`, `_file`. */
export function iconName(entry: DirEntry): string {
  const name = entry.name.toLowerCase();
  if (name === "..") return "_folder_open";
  if (entry.kind === "dir")
    return FOLDERS[name] ?? (entry.symlink ? "folder_symlink" : "_folder");
  const known =
    FILE_NAMES[name] ??
    FILE_PREFIXES.find(([prefix]) => name.startsWith(prefix))?.[1];
  if (known) return known;
  const parts = name.split(".");
  if (parts.length > 2) {
    const double = DOUBLE_EXTENSIONS[parts.slice(-2).join(".")];
    if (double) return double;
  }
  const byExtension =
    parts.length > 1 && parts[0] ? EXTENSIONS[parts.at(-1) ?? ""] : undefined;
  if (byExtension) return byExtension;
  if (entry.symlink) return "symlink";
  return entry.kind === "executable" ? "bash" : "_file";
}

/** URL of `entry`'s icon (the generic file icon if its own isn't bundled). */
export function iconUrl(entry: DirEntry): string | undefined {
  return ICON_URLS[iconName(entry)] ?? ICON_URLS._file;
}

/** Names of the bundled icons, for tests. */
export const bundledIcons = (): string[] => Object.keys(ICON_URLS);
