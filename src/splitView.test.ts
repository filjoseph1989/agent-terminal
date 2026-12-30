// @vitest-environment happy-dom
import { beforeEach, describe, expect, it, vi } from "vitest";

import { SplitView } from "./splitView";

function pane(name: string): HTMLElement {
  const el = document.createElement("div");
  el.className = "terminal-pane";
  el.dataset.name = name;
  return el;
}

function parts(view: SplitView) {
  const q = (selector: string) => view.element.querySelector(selector);
  const strip = q(".split-strip") as HTMLElement;
  const scroller = q(".splits-scroller") as HTMLElement;
  const columns = [...strip.children].filter(
    (el) => !el.classList.contains("split-divider"),
  ) as HTMLElement[];
  const dots = [...view.element.querySelectorAll(".splits-dot")];
  return { strip, scroller, columns, dots };
}

/** happy-dom has no layout: give the scroller and columns fixed boxes. */
function layOut(view: SplitView, viewWidth: number, columnWidth: number): void {
  const { scroller, columns } = parts(view);
  Object.defineProperty(scroller, "clientWidth", { value: viewWidth });
  Object.defineProperty(scroller, "scrollWidth", {
    value: columns.length * columnWidth,
  });
  columns.forEach((column, index) => {
    Object.defineProperty(column, "offsetLeft", { value: index * columnWidth });
    Object.defineProperty(column, "offsetWidth", { value: columnWidth });
  });
}

describe("SplitView", () => {
  let first: HTMLElement;
  let view: SplitView;

  beforeEach(() => {
    first = pane("a");
    view = new SplitView(first);
    document.body.replaceChildren(view.element);
  });

  it("starts with one column that doesn't scroll", () => {
    expect(parts(view).columns).toEqual([first]);
    expect(view.element.classList.contains("scrolling")).toBe(false);
  });

  it("shares the width between two columns", () => {
    const b = pane("b");
    view.split(first, b, "right");
    const { columns } = parts(view);
    expect(columns).toEqual([first, b]);
    expect(columns.map((c) => c.style.flexGrow)).toEqual(["1", "1"]);
    expect(view.element.classList.contains("scrolling")).toBe(false);
  });

  it("scrolls from three columns on, with a dot per column", () => {
    const b = pane("b");
    const c = pane("c");
    view.split(first, b, "right");
    view.split(b, c, "right");
    expect(parts(view).columns).toEqual([first, b, c]);
    expect(parts(view).dots).toHaveLength(3);
    expect(view.element.classList.contains("scrolling")).toBe(true);
  });

  it("puts a new column right after the pane's column", () => {
    const b = pane("b");
    const c = pane("c");
    view.split(first, b, "right");
    view.split(first, c, "right");
    expect(parts(view).columns).toEqual([first, c, b]);
  });

  it("stacks a down split in its column, keeping the column's width", () => {
    const b = pane("b");
    first.style.setProperty("--column", "0.7");
    view.split(first, b, "down");
    const [column] = parts(view).columns;
    expect(column?.classList.contains("split-column")).toBe(true);
    expect(column?.style.getPropertyValue("--column")).toBe("0.7");
    expect(column?.querySelectorAll(".terminal-pane")).toHaveLength(2);
  });

  it("adds a column after the stack, not a row inside it, from a stacked pane", () => {
    const b = pane("b");
    const c = pane("c");
    view.split(first, b, "down");
    view.split(b, c, "right");
    const { columns } = parts(view);
    expect(columns).toHaveLength(2);
    expect(columns[1]).toBe(c);
    expect(view.element.querySelector(".split-column .split-row")).toBeNull();
  });

  it("goes back to equal shares when a column closes and two are left", () => {
    const b = pane("b");
    const c = pane("c");
    view.split(first, b, "right");
    view.split(b, c, "right");
    view.remove(c);
    const { columns, dots } = parts(view);
    expect(columns).toEqual([first, b]);
    expect(columns.map((col) => col.style.flexGrow)).toEqual(["1", "1"]);
    expect(dots).toHaveLength(2);
    expect(view.element.classList.contains("scrolling")).toBe(false);
  });

  it("unwraps a stack left with one pane, keeping its width", () => {
    const b = pane("b");
    first.style.setProperty("--column", "0.7");
    view.split(first, b, "down");
    view.remove(b);
    const [column] = parts(view).columns;
    expect(column).toBe(first);
    expect(first.style.getPropertyValue("--column")).toBe("0.7");
  });

  describe("while scrolling", () => {
    let c: HTMLElement;

    beforeEach(() => {
      const b = pane("b");
      c = pane("c");
      view.split(first, b, "right");
      view.split(b, c, "right");
      layOut(view, 1000, 500);
    });

    it("slides a column that is off to the right into view", () => {
      const { scroller } = parts(view);
      const scrollTo = vi.fn();
      scroller.scrollTo = scrollTo as typeof scroller.scrollTo;
      view.reveal(c);
      expect(scrollTo).toHaveBeenCalledWith({ left: 500, behavior: "smooth" });
    });

    it("doesn't move for a column already in view", () => {
      const { scroller } = parts(view);
      const scrollTo = vi.fn();
      scroller.scrollTo = scrollTo as typeof scroller.scrollTo;
      view.reveal(first);
      expect(scrollTo).not.toHaveBeenCalled();
    });

    it("marks the active column's dot and the ones in view", () => {
      view.reveal(first);
      const { dots } = parts(view);
      expect(dots.map((d) => d.classList.contains("active"))).toEqual([
        true,
        false,
        false,
      ]);
      expect(dots.map((d) => d.classList.contains("visible"))).toEqual([
        true,
        true,
        false,
      ]);
      expect(view.element.classList.contains("more-right")).toBe(true);
      expect(view.element.classList.contains("more-left")).toBe(false);
    });

    it("takes sideways wheel events from the terminals and slides the row", () => {
      const { scroller } = parts(view);
      const sideways = new WheelEvent("wheel", {
        deltaX: 120,
        cancelable: true,
        bubbles: true,
      });
      c.dispatchEvent(sideways);
      expect(sideways.defaultPrevented).toBe(true);
      expect(scroller.scrollLeft).toBe(120);
    });

    it("leaves up-and-down wheel events to the terminals", () => {
      const vertical = new WheelEvent("wheel", {
        deltaY: 120,
        cancelable: true,
        bubbles: true,
      });
      c.dispatchEvent(vertical);
      expect(vertical.defaultPrevented).toBe(false);
    });
  });
  it("reports each column's panes and sizes, and applies them back", () => {
    const b = pane("b");
    const c = pane("c");
    view.split(first, b, "right");
    view.split(b, c, "down");
    const names = view
      .shape()
      .map((column) => column.panes.map(({ pane }) => pane.dataset.name));
    expect(names).toEqual([["a"], ["b", "c"]]);

    view.resize([
      { grow: 3, width: 0.75, panes: [{ grow: 1 }] },
      {
        grow: 1,
        width: 0.1,
        panes: [{ grow: 2 }, { grow: 1 }],
      },
    ]);
    const sizes = view.shape().map(({ grow, width, panes }) => ({
      grow,
      width,
      panes: panes.map((each) => each.grow),
    }));
    // A width below the smallest column is raised to it.
    expect(sizes).toEqual([
      { grow: 3, width: 0.75, panes: [1] },
      { grow: 1, width: 0.25, panes: [2, 1] },
    ]);
  });

  it("tells the app after a divider drag", () => {
    const onResize = vi.fn();
    const own = new SplitView(pane("x"), onResize);
    document.body.replaceChildren(own.element);
    own.split(parts(own).columns[0] as HTMLElement, pane("y"), "right");
    const divider = own.element.querySelector(".split-divider") as HTMLElement;
    divider.setPointerCapture = () => {};
    divider.dispatchEvent(new PointerEvent("pointerdown", { pointerId: 1 }));
    expect(onResize).not.toHaveBeenCalled();
    divider.dispatchEvent(new PointerEvent("pointerup", { pointerId: 1 }));
    expect(onResize).toHaveBeenCalledOnce();
  });
  it("gives new columns the configured width, the first one too", () => {
    view.setNewColumnWidth(0.4);
    view.split(first, pane("b"), "right");
    expect(view.shape().map((column) => column.width)).toEqual([0.4, 0.4]);
    view.setNewColumnWidth(0.1);
    view.split(first, pane("c"), "right");
    expect(view.shape().map((column) => column.width)).toEqual([
      0.4, 0.25, 0.4,
    ]);
  });
});
