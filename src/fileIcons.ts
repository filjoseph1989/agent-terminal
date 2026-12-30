// Catppuccin file icons for the `ls` list, from github.com/catppuccin/vscode-icons (MIT,
// see src/icons/catppuccin/LICENSE). Only the icons named below are bundled, in the dark
// (Mocha) flavour; the light theme recolours them to the light (Latte) flavour, which is
// how Catppuccin makes its light set.
import type { Theme } from "./appearance";
import type { DirEntry } from "./ipc";

/** Icon SVG sources by name, e.g. `typescript`. */
const ICON_SVGS: Readonly<Record<string, string>> = Object.fromEntries(
  Object.entries(
    import.meta.glob<string>("./icons/catppuccin/*.svg", {
      eager: true,
      query: "?raw",
      import: "default",
    }),
  ).map(([path, svg]) => [path.slice(path.lastIndexOf("/") + 1, -4), svg]),
);

/** Each Mocha colour the icons use, and its Latte counterpart. */
const MOCHA_TO_LATTE: Readonly<Record<string, string>> = {
  "#cdd6f4": "#4c4f69", // text
  "#7f849c": "#8c8fa1", // overlay1
  "#f5e0dc": "#dc8a78", // rosewater
  "#f2cdcd": "#dd7878", // flamingo
  "#f5c2e7": "#ea76cb", // pink
  "#cba6f7": "#8839ef", // mauve
  "#f38ba8": "#d20f39", // red
  "#eba0ac": "#e64553", // maroon
  "#fab387": "#fe640b", // peach
  "#f9e2af": "#df8e1d", // yellow
  "#a6e3a1": "#40a02b", // green
  "#94e2d5": "#179299", // teal
  "#89dceb": "#04a5e5", // sky
  "#74c7ec": "#209fb5", // sapphire
  "#89b4fa": "#1e66f5", // blue
  "#b4befe": "#7287fd", // lavender
};

/** `svg` in the light flavour. */
export function toLatte(svg: string): string {
  return svg.replace(
    /#[0-9a-f]{6}\b/gi,
    (color) => MOCHA_TO_LATTE[color.toLowerCase()] ?? color,
  );
}

const urls = new Map<string, string>();

/** A data URL for icon `name` in `theme`, made once. */
function urlFor(name: string, theme: Theme): string | undefined {
  const key = `${theme}:${name}`;
  let url = urls.get(key);
  if (url === undefined) {
    const svg = ICON_SVGS[name];
    if (svg === undefined) return undefined;
    url = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(
      theme === "light" ? toLatte(svg) : svg,
    )}`;
    urls.set(key, url);
  }
  return url;
}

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

/** URL of `entry`'s icon in `theme` (the generic file icon if its own isn't bundled). */
export function iconUrl(entry: DirEntry, theme: Theme): string | undefined {
  return urlFor(iconName(entry), theme) ?? urlFor("_file", theme);
}

/** The bundled icons' SVG sources by name, for tests. */
export const bundledIcons = (): Readonly<Record<string, string>> => ICON_SVGS;
