// The terminal area's split panes, as nested flex boxes:
//
//   div.splits (root)
//   └── pane, or div.split.split-row / .split-column
//       ├── pane or nested split
//       ├── div.split-divider (draggable)
//       └── pane or nested split
//
// Each child's share of its split is its flex-grow (flex-basis 0), so a divider drag
// only moves grow between its two neighbours. Splitting in the same direction as the
// parent adds a sibling instead of nesting, so three side-by-side panes stay equal.

export type SplitDirection = "right" | "down";

/** Smallest pane size a divider drag leaves, in px. */
const MIN_PANE = 80;

function grow(el: HTMLElement): number {
  return Number(el.style.flexGrow) || 1;
}

function setGrow(el: HTMLElement, value: number): void {
  el.style.flex = `${value} 1 0`;
}

function isSplit(el: Element | null): el is HTMLElement {
  return el instanceof HTMLElement && el.classList.contains("split");
}

function divider(row: boolean): HTMLElement {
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
    const start = (r: DOMRect): number => (row ? r.left : r.top);
    const size = (r: DOMRect): number => (row ? r.width : r.height);
    const first = before.getBoundingClientRect();
    const total = size(first) + size(after.getBoundingClientRect());
    const shares = grow(before) + grow(after);
    const move = (event: PointerEvent): void => {
      const pointer = row ? event.clientX : event.clientY;
      const px = Math.min(
        Math.max(pointer - start(first), MIN_PANE),
        total - MIN_PANE,
      );
      const share = (shares * px) / total;
      setGrow(before, share);
      setGrow(after, shares - share);
    };
    el.addEventListener("pointermove", move);
    el.addEventListener(
      "pointerup",
      () => {
        el.removeEventListener("pointermove", move);
      },
      { once: true },
    );
  });
  return el;
}

export class SplitView {
  readonly element: HTMLElement;

  constructor(first: HTMLElement) {
    this.element = document.createElement("div");
    this.element.className = "splits";
    setGrow(first, 1);
    this.element.append(first);
  }

  /** Puts `added` beside `target`, sharing the space `target` had. */
  split(
    target: HTMLElement,
    added: HTMLElement,
    direction: SplitDirection,
  ): void {
    const row = direction === "right";
    const parent = target.parentElement;
    if (!parent) return;
    if (
      isSplit(parent) &&
      parent.classList.contains(row ? "split-row" : "split-column")
    ) {
      const half = grow(target) / 2;
      setGrow(target, half);
      setGrow(added, half);
      target.after(divider(row), added);
      return;
    }
    const split = document.createElement("div");
    split.className = `split ${row ? "split-row" : "split-column"}`;
    setGrow(split, grow(target));
    target.replaceWith(split);
    setGrow(target, 1);
    setGrow(added, 1);
    split.append(target, divider(row), added);
  }

  /** Takes `pane` out; its space goes to its neighbour. A split left with one child is unwrapped. */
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
    const [only, ...rest] = parent.children;
    if (only instanceof HTMLElement && rest.length === 0) {
      setGrow(only, grow(parent));
      parent.replaceWith(only);
    }
  }
}
