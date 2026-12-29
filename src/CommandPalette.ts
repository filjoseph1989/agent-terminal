// The ⌘K palette: a search box over the app that finds actions, recent files and the
// project's files as you type. Enter runs the highlighted one; Esc closes.
import { rank, type Match } from "./fuzzy";

export type PaletteKind = "action" | "recent" | "file";

export interface PaletteItem {
  kind: PaletteKind;
  /** What is shown and matched, e.g. "New Claude session" or "src/App.ts". */
  label: string;
  /** Shown dimmed on the right, e.g. a shortcut. */
  hint?: string;
  run: () => void;
}

/** Rows drawn at most; typing narrows the rest. */
const MAX_ROWS = 50;
/** Lifts recent files above project files and actions with a similar match. */
const RECENT_BOOST = 6;

export class CommandPalette {
  readonly element = document.createElement("div");
  private readonly input = document.createElement("input");
  private readonly list = document.createElement("ul");
  private items: PaletteItem[] = [];
  private shown: { item: PaletteItem; match: Match }[] = [];
  private selected = 0;
  /** Focus to give back on close (usually the prompt line). */
  private returnFocus: HTMLElement | null = null;

  constructor() {
    this.element.className = "palette-backdrop";
    this.element.hidden = true;
    const box = document.createElement("div");
    box.className = "palette";
    box.setAttribute("role", "dialog");
    box.ariaLabel = "Command palette";
    Object.assign(this.input, {
      className: "palette-input",
      type: "text",
      spellcheck: false,
      autocomplete: "off",
      placeholder: "Search actions and files…",
      ariaLabel: "Search actions and files",
    });
    this.list.className = "palette-list";
    this.list.setAttribute("role", "listbox");
    box.append(this.input, this.list);
    this.element.append(box);

    this.input.addEventListener("input", () => {
      this.selected = 0;
      this.render();
    });
    this.input.addEventListener("keydown", (event) => {
      this.onKeyDown(event);
    });
    // A click outside the box closes it.
    this.element.addEventListener("mousedown", (event) => {
      if (event.target === this.element) {
        event.preventDefault();
        this.close();
      }
    });
    this.list.addEventListener("mousedown", (event) => {
      // Keep focus in the search box.
      event.preventDefault();
      const row = (event.target as HTMLElement).closest("li");
      const index = row ? Number(row.dataset.index) : NaN;
      if (!Number.isNaN(index)) this.choose(index);
    });
  }

  get isOpen(): boolean {
    return !this.element.hidden;
  }

  /** Opens with `items`; more can follow with `addItems` (e.g. once files are listed). */
  open(items: PaletteItem[]): void {
    this.items = items;
    this.returnFocus =
      document.activeElement instanceof HTMLElement
        ? document.activeElement
        : null;
    this.input.value = "";
    this.selected = 0;
    this.element.hidden = false;
    this.render();
    this.input.focus();
  }

  /** Adds items while open, keeping the selection where it is. */
  addItems(items: PaletteItem[]): void {
    if (!this.isOpen) return;
    this.items = [...this.items, ...items];
    this.render();
  }

  close(): void {
    if (!this.isOpen) return;
    this.element.hidden = true;
    this.items = [];
    this.shown = [];
    this.list.replaceChildren();
    this.returnFocus?.focus();
    this.returnFocus = null;
  }

  private onKeyDown(event: KeyboardEvent): void {
    const down =
      event.key === "ArrowDown" || (event.ctrlKey && event.key === "n");
    const up = event.key === "ArrowUp" || (event.ctrlKey && event.key === "p");
    if (down || up) {
      event.preventDefault();
      if (this.shown.length === 0) return;
      const step = down ? 1 : -1;
      this.selected =
        (this.selected + step + this.shown.length) % this.shown.length;
      this.highlight();
    } else if (event.key === "Enter") {
      event.preventDefault();
      this.choose(this.selected);
    } else if (event.key === "Escape") {
      event.preventDefault();
      this.close();
    }
  }

  private choose(index: number): void {
    const chosen = this.shown[index];
    if (!chosen) return;
    this.close();
    chosen.item.run();
  }

  private render(): void {
    const query = this.input.value;
    // With nothing typed: recent files and actions; project files appear once you type.
    const candidates = query.trim()
      ? this.items
      : this.items.filter((item) => item.kind !== "file");
    this.shown = rank(
      candidates,
      query,
      (item) => item.label,
      (item) => (item.kind === "recent" ? RECENT_BOOST : 0),
    ).slice(0, MAX_ROWS);
    this.selected = Math.min(this.selected, Math.max(0, this.shown.length - 1));
    if (this.shown.length === 0) {
      const empty = document.createElement("li");
      empty.className = "palette-empty";
      empty.textContent = "No matches";
      this.list.replaceChildren(empty);
      return;
    }
    this.list.replaceChildren(
      ...this.shown.map(({ item, match }, index) =>
        this.row(item, match, index),
      ),
    );
    this.highlight();
  }

  private row(item: PaletteItem, match: Match, index: number): HTMLLIElement {
    const row = document.createElement("li");
    row.className = "palette-row";
    row.dataset.index = String(index);
    row.setAttribute("role", "option");
    const label = document.createElement("span");
    label.className = "palette-label";
    label.append(...highlighted(item.label, match.positions));
    const kind = document.createElement("span");
    kind.className = `palette-kind ${item.kind}`;
    kind.textContent = item.kind;
    row.append(kind, label);
    if (item.hint) {
      const hint = document.createElement("span");
      hint.className = "palette-hint";
      hint.textContent = item.hint;
      row.append(hint);
    }
    return row;
  }

  private highlight(): void {
    for (const [index, row] of [...this.list.children].entries()) {
      const active = index === this.selected;
      row.classList.toggle("selected", active);
      row.ariaSelected = String(active);
      if (active) row.scrollIntoView({ block: "nearest" });
    }
  }
}

/** `text` as text nodes, with the matched letters wrapped in `<mark>`. */
function highlighted(text: string, positions: readonly number[]): Node[] {
  const marked = new Set(positions);
  const nodes: Node[] = [];
  let run = "";
  let runMarked = false;
  const flush = (): void => {
    if (!run) return;
    if (runMarked) {
      const mark = document.createElement("mark");
      mark.textContent = run;
      nodes.push(mark);
    } else {
      nodes.push(document.createTextNode(run));
    }
    run = "";
  };
  // By UTF-16 index, as the positions are.
  for (let index = 0; index < text.length; index++) {
    const isMarked = marked.has(index);
    if (isMarked !== runMarked) {
      flush();
      runMarked = isMarked;
    }
    run += text.charAt(index);
  }
  flush();
  return nodes;
}
