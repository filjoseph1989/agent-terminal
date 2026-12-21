// Prompt-line history with ↑/↓ navigation, saved in localStorage.

type Store = Pick<Storage, "getItem" | "setItem">;

export class History {
  private readonly entries: string[];
  /** Position while navigating; equals `entries.length` when not navigating. */
  private index: number;
  /** What was typed before navigation started, restored by moving past the newest entry. */
  private draft = "";

  constructor(
    private readonly store: Store,
    private readonly key: string,
    private readonly limit = 1000,
  ) {
    this.entries = History.load(store, key);
    this.index = this.entries.length;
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

  add(line: string): void {
    const text = line.trim();
    if (text && this.entries.at(-1) !== text) {
      this.entries.push(text);
      this.entries.splice(0, Math.max(0, this.entries.length - this.limit));
      this.store.setItem(this.key, JSON.stringify(this.entries));
    }
    this.reset();
  }

  /** The older entry, or `undefined` at the oldest. `current` is kept as the draft. */
  previous(current: string): string | undefined {
    if (this.index === this.entries.length) this.draft = current;
    if (this.index === 0) return undefined;
    this.index -= 1;
    return this.entries[this.index];
  }

  /** The newer entry, the draft after the newest, or `undefined` when not navigating. */
  next(): string | undefined {
    if (this.index >= this.entries.length) return undefined;
    this.index += 1;
    return this.index === this.entries.length
      ? this.draft
      : this.entries[this.index];
  }

  reset(): void {
    this.index = this.entries.length;
    this.draft = "";
  }
}
