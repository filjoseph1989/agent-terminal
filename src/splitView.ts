// The terminal area's split panes: a row of columns, each a pane or a stack of panes.
//
//   div.splits (root: the dots and edge fades sit over the scroller)
//   ├── div.splits-scroller (scrolls sideways once there are three or more columns)
//   │   └── div.split.split-row.split-strip
//   │       ├── pane, or div.split.split-column (panes stacked, with dividers)
//   │       ├── div.split-divider (draggable)
//   │       └── …
//   └── div.splits-dots
//
// With one or two columns they share the width: each child's share is its flex-grow
// (flex-basis 0), so a divider drag only moves grow between its two neighbours. From
// three columns on, each column is a fraction of the visible width (`--column`, half by
// default), the row slides left and right, and dragging a divider sizes the column on
// its left. Stacked panes always share their column's height.

export type SplitDirection = "right" | "down";

/** A column's sizes, with its panes' sizes top to bottom. */
export interface ColumnSizes {
  /** Share of the width while columns share it. */
  grow: number;
  /** Share of the view while the row slides. */
  width: number;
  /** Each pane's share of the column's height. */
  panes: readonly { grow: number }[];
}

/** A column as `shape()` reports it: its sizes and its panes. */
export interface ColumnShape extends ColumnSizes {
  panes: { pane: HTMLElement; grow: number }[];
}

/** Smallest pane size a divider drag leaves, in px. */
const MIN_PANE = 80;
/** Columns from which the row scrolls instead of sharing the width. */
const SCROLL_FROM = 3;
/** A column's default and smallest width while scrolling, as a share of the view. */
const COLUMN_WIDTH = 0.5;
const MIN_COLUMN = 0.25;

function clampWidth(value: number): number {
  return Math.min(Math.max(value, MIN_COLUMN), 1);
}
/** Quiet time after the last sideways wheel event before snapping to a column. */
const SNAP_DELAY_MS = 140;

function grow(el: HTMLElement): number {
  return Number(el.style.flexGrow) || 1;
}

function setGrow(el: HTMLElement, value: number): void {
  el.style.flex = `${value} 1 0`;
}

function columnWidth(el: HTMLElement): number {
  return Number(el.style.getPropertyValue("--column")) || COLUMN_WIDTH;
}

function setColumnWidth(el: HTMLElement, value: number): void {
  el.style.setProperty("--column", String(value));
}

function isSplit(el: Element | null): el is HTMLElement {
  return el instanceof HTMLElement && el.classList.contains("split");
}

function isDivider(el: Element): boolean {
  return el.classList.contains("split-divider");
}

export class SplitView {
  readonly element = document.createElement("div");
  private readonly scroller = document.createElement("div");
  private readonly strip = document.createElement("div");
  private readonly dots = document.createElement("div");
  /** The column holding the active pane, marked in the dots. */
  private activeColumn: HTMLElement | null = null;
  private snapTimer: ReturnType<typeof setTimeout> | undefined;
  /** A new column's width while the row slides (the settings file's `columnWidth`). */
  private newColumnWidth = COLUMN_WIDTH;

  /** `onResize` runs after a divider drag. */
  constructor(
    first: HTMLElement,
    private readonly onResize: () => void = () => {},
  ) {
    this.element.className = "splits";
    this.scroller.className = "splits-scroller";
    this.strip.className = "split split-row split-strip";
    this.dots.className = "splits-dots";
    this.dots.setAttribute("role", "tablist");
    this.dots.setAttribute("aria-label", "Panes");
    setGrow(first, 1);
    this.strip.append(first);
    this.scroller.append(this.strip);
    this.element.append(this.scroller, this.dots);
    this.scroller.addEventListener("scroll", () => {
      this.updateIndicators();
    });
    // Sideways swipes and ⇧-scrolling slide the row. Taken before the terminals see them
    // (they'd use the wheel for their scrollback), then snapped to a column edge.
    this.scroller.addEventListener("wheel", (event) => this.onWheel(event), {
      capture: true,
      passive: false,
    });
    new ResizeObserver(() => {
      this.updateIndicators();
    }).observe(this.scroller);
    this.updateMode();
  }

  /**
   * Puts `added` beside `target`: to the right, a new column after `target`'s; down,
   * below `target` in its column, sharing the space `target` had.
   */
  split(
    target: HTMLElement,
    added: HTMLElement,
    direction: SplitDirection,
  ): void {
    if (direction === "right") {
      const column = this.columnOf(target);
      if (!column) return;
      setGrow(added, 1);
      setColumnWidth(added, this.newColumnWidth);
      column.after(this.divider(true), added);
      // Back to equal shares, so a second column gets half. The first column has no
      // width yet: it gets the new-column width too.
      for (const each of this.columns()) {
        setGrow(each, 1);
        if (!each.style.getPropertyValue("--column"))
          setColumnWidth(each, this.newColumnWidth);
      }
      this.updateMode();
      return;
    }
    const parent = target.parentElement;
    if (!parent) return;
    if (parent.classList.contains("split-column")) {
      const half = grow(target) / 2;
      setGrow(target, half);
      setGrow(added, half);
      target.after(this.divider(false), added);
      return;
    }
    // A column of one pane becomes a stack; the stack keeps the column's size.
    const stack = document.createElement("div");
    stack.className = "split split-column";
    setGrow(stack, grow(target));
    setColumnWidth(stack, columnWidth(target));
    target.replaceWith(stack);
    setGrow(target, 1);
    setGrow(added, 1);
    stack.append(target, this.divider(false), added);
    if (this.activeColumn === target) this.activeColumn = stack;
    this.updateIndicators();
  }

  /** Takes `pane` out; its space goes to its neighbour. A stack left with one pane is unwrapped. */
  remove(pane: HTMLElement): void {
    const parent = pane.parentElement;
    if (!isSplit(parent)) return;
    const gap =
      pane.previousElementSibling ?? pane.nextElementSibling ?? undefined;
    const neighbour =
      gap === pane.previousElementSibling
        ? gap?.previousElementSibling
        : gap?.nextElementSibling;
    if (neighbour instanceof HTMLElement)
      setGrow(neighbour, grow(neighbour) + grow(pane));
    gap?.remove();
    pane.remove();
    if (parent === this.strip) {
      if (this.activeColumn === pane) this.activeColumn = null;
      if (this.columns().length < SCROLL_FROM)
        for (const each of this.columns()) setGrow(each, 1);
      this.updateMode();
      return;
    }
    const [only, ...rest] = parent.children;
    if (only instanceof HTMLElement && rest.length === 0) {
      setGrow(only, grow(parent));
      setColumnWidth(only, columnWidth(parent));
      if (this.activeColumn === parent) this.activeColumn = only;
      parent.replaceWith(only);
    }
    this.updateIndicators();
  }

  /** Marks `pane`'s column as active and slides it fully into view. */
  reveal(pane: HTMLElement): void {
    const column = this.columnOf(pane);
    if (!column) return;
    this.activeColumn = column;
    this.scrollToColumn(column);
    this.updateIndicators();
  }

  /** Sets the width new columns get while the row slides; open columns keep theirs. */
  setNewColumnWidth(value: number): void {
    this.newColumnWidth = clampWidth(value);
  }

  /** The columns left to right, with their panes and sizes. */
  shape(): ColumnShape[] {
    return this.columns().map((column) => ({
      grow: grow(column),
      width: columnWidth(column),
      panes: column.classList.contains("split-column")
        ? [...column.children]
            .filter(
              (el): el is HTMLElement =>
                el instanceof HTMLElement && !isDivider(el),
            )
            .map((pane) => ({ pane, grow: grow(pane) }))
        : [{ pane: column, grow: 1 }],
    }));
  }

  /** Sets the sizes of the columns and panes `shape()` reports, in the same order. */
  resize(sizes: readonly ColumnSizes[]): void {
    this.shape().forEach((column, index) => {
      const size = sizes[index];
      if (!size) return;
      const element = this.columns()[index];
      if (!element) return;
      setGrow(element, size.grow);
      setColumnWidth(element, clampWidth(size.width));
      if (column.panes.length < 2) return;
      column.panes.forEach(({ pane }, row) => {
        const share = size.panes[row]?.grow;
        if (share !== undefined && share > 0) setGrow(pane, share);
      });
    });
    this.updateIndicators();
  }

  private get scrolling(): boolean {
    return this.element.classList.contains("scrolling");
  }

  /** The strip's columns, in order. */
  private columns(): HTMLElement[] {
    return [...this.strip.children].filter(
      (el): el is HTMLElement => el instanceof HTMLElement && !isDivider(el),
    );
  }

  /** The column (a direct child of the strip) that holds `el`. */
  private columnOf(el: HTMLElement): HTMLElement | null {
    let node: HTMLElement | null = el;
    while (node && node.parentElement !== this.strip) node = node.parentElement;
    return node;
  }

  private updateMode(): void {
    const columns = this.columns();
    this.element.classList.toggle("scrolling", columns.length >= SCROLL_FROM);
    this.dots.replaceChildren(
      ...columns.map((column, index) => {
        const dot = document.createElement("button");
        dot.type = "button";
        dot.className = "splits-dot";
        dot.setAttribute("role", "tab");
        dot.setAttribute("aria-label", `Pane ${index + 1}`);
        dot.addEventListener("click", () => {
          this.scrollToColumn(column);
        });
        return dot;
      }),
    );
    if (!this.scrolling) this.scroller.scrollLeft = 0;
    this.updateIndicators();
  }

  /** Dots for the columns in view and the active one, and fades on edges with more. */
  private updateIndicators(): void {
    if (!this.scrolling) return;
    const left = this.scroller.scrollLeft;
    const right = left + this.scroller.clientWidth;
    this.columns().forEach((column, index) => {
      const start = column.offsetLeft;
      const end = start + column.offsetWidth;
      const shown = Math.min(end, right) - Math.max(start, left);
      const dot = this.dots.children[index];
      dot?.classList.toggle("visible", shown >= column.offsetWidth / 2);
      dot?.classList.toggle("active", column === this.activeColumn);
      dot?.setAttribute("aria-selected", String(column === this.activeColumn));
    });
    const max = this.scroller.scrollWidth - this.scroller.clientWidth;
    this.element.classList.toggle("more-left", left > 1);
    this.element.classList.toggle("more-right", left < max - 1);
  }

  /** Scrolls the least needed to show all of `column` (its left edge, if wider than the view). */
  private scrollToColumn(column: HTMLElement): void {
    if (!this.scrolling) return;
    const left = this.scroller.scrollLeft;
    const view = this.scroller.clientWidth;
    const start = column.offsetLeft;
    const end = start + column.offsetWidth;
    let target = left;
    if (start < left || end - start > view) target = start;
    else if (end > left + view) target = end - view;
    if (target !== left)
      this.scroller.scrollTo({ left: target, behavior: "smooth" });
  }

  private onWheel(event: WheelEvent): void {
    if (!this.scrolling) return;
    const sideways =
      Math.abs(event.deltaX) > Math.abs(event.deltaY)
        ? event.deltaX
        : event.shiftKey
          ? event.deltaY
          : 0;
    if (sideways === 0) return;
    event.preventDefault();
    event.stopPropagation();
    this.scroller.scrollLeft += sideways;
    clearTimeout(this.snapTimer);
    this.snapTimer = setTimeout(() => {
      this.snap();
    }, SNAP_DELAY_MS);
  }

  /** Lines the nearest column edge up with the view's left edge (or the row's end). */
  private snap(): void {
    const left = this.scroller.scrollLeft;
    const max = this.scroller.scrollWidth - this.scroller.clientWidth;
    let best = max;
    for (const column of this.columns()) {
      const start = Math.min(column.offsetLeft, max);
      if (Math.abs(start - left) < Math.abs(best - left)) best = start;
    }
    if (Math.abs(best - left) > 1)
      this.scroller.scrollTo({ left: best, behavior: "smooth" });
  }

  private divider(row: boolean): HTMLElement {
    const el = document.createElement("div");
    el.className = "split-divider";
    el.setAttribute("role", "separator");
    el.setAttribute("aria-orientation", row ? "vertical" : "horizontal");
    el.addEventListener("pointerdown", (down) => {
      const before = el.previousElementSibling;
      const after = el.nextElementSibling;
      if (!(before instanceof HTMLElement) || !(after instanceof HTMLElement))
        return;
      down.preventDefault();
      el.setPointerCapture(down.pointerId);
      const move =
        row && this.scrolling
          ? this.sizeColumn(before)
          : this.shareSpace(before, after, row);
      el.addEventListener("pointermove", move);
      el.addEventListener(
        "pointerup",
        () => {
          el.removeEventListener("pointermove", move);
          this.updateIndicators();
          this.onResize();
        },
        { once: true },
      );
    });
    return el;
  }

  /** A drag that moves space between `before` and `after`. */
  private shareSpace(
    before: HTMLElement,
    after: HTMLElement,
    row: boolean,
  ): (event: PointerEvent) => void {
    const start = (r: DOMRect): number => (row ? r.left : r.top);
    const size = (r: DOMRect): number => (row ? r.width : r.height);
    const first = before.getBoundingClientRect();
    const total = size(first) + size(after.getBoundingClientRect());
    const shares = grow(before) + grow(after);
    return (event) => {
      const pointer = row ? event.clientX : event.clientY;
      const px = Math.min(
        Math.max(pointer - start(first), MIN_PANE),
        total - MIN_PANE,
      );
      const share = (shares * px) / total;
      setGrow(before, share);
      setGrow(after, shares - share);
    };
  }

  /** A drag that sizes `column` alone while the row scrolls; the columns after it move along. */
  private sizeColumn(column: HTMLElement): (event: PointerEvent) => void {
    const left = column.getBoundingClientRect().left;
    const view = this.scroller.clientWidth;
    const gap =
      parseFloat(getComputedStyle(this.element).getPropertyValue("--gap")) || 0;
    return (event) => {
      // The width formula in styles.css, solved for the share.
      const share = (event.clientX - left + gap) / (view + gap);
      setColumnWidth(column, clampWidth(share));
    };
  }
}
