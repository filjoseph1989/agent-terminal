// Files recently opened in the editor, newest first, saved in localStorage per launch
// folder for the ⌘K palette.

type Store = Pick<Storage, "getItem" | "setItem">;

export class RecentFiles {
  private paths: string[];

  constructor(
    private readonly store: Store,
    private readonly key: string,
    private readonly limit = 30,
  ) {
    this.paths = RecentFiles.load(store, key);
  }

  private static load(store: Store, key: string): string[] {
    try {
      const parsed: unknown = JSON.parse(store.getItem(key) ?? "[]");
      return Array.isArray(parsed)
        ? parsed.filter((item): item is string => typeof item === "string")
        : [];
    } catch {
      return [];
    }
  }

  /** Absolute paths, newest first. */
  get list(): readonly string[] {
    return this.paths;
  }

  /** Moves `path` (absolute) to the front. */
  add(path: string): void {
    this.paths = [path, ...this.paths.filter((p) => p !== path)].slice(
      0,
      this.limit,
    );
    this.store.setItem(this.key, JSON.stringify(this.paths));
  }

  /** Forgets `path`, e.g. after it was deleted. */
  remove(path: string): void {
    if (!this.paths.includes(path)) return;
    this.paths = this.paths.filter((p) => p !== path);
    this.store.setItem(this.key, JSON.stringify(this.paths));
  }
}
