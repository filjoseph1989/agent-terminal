// Window layout:
//   ┌──────────── main ────────────┬─┬── side panel ──┐
//   │ terminal                     │ │ editor         │
//   ├──────────────────────────────┤ │                │
//   │ bottom pane (Claude)         │ │                │
//   │ prompt line                  │ │                │
//   └──────────────────────────────┴─┴────────────────┘
// Both extra panes have a draggable divider that shows only while the pane does.
// Sizes are saved in localStorage.

const SIDE_KEY = "layout:panelWidth";
const BOTTOM_KEY = "layout:bottomHeight";
const MIN_PANE = 120;
const MIN_SIDE = 260;
const MIN_MAIN = 320;

export interface Layout {
  /** Left column, for the terminal and prompt line. */
  main: HTMLElement;
  /** Puts `panel` on the right of everything. */
  attachSide: (panel: HTMLElement) => void;
  /** Puts `pane` in the main column, just above `before`. */
  attachBottom: (pane: HTMLElement, before: HTMLElement) => void;
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), max);
}

/** Creates a divider for `pane` that resizes it while dragged. */
function divider(
  pane: HTMLElement,
  orientation: "vertical" | "horizontal",
  storageKey: string,
  sizeFor: (event: PointerEvent) => number,
): HTMLElement {
  const vertical = orientation === "vertical";
  const property = vertical ? "width" : "height";
  const el = document.createElement("div");
  el.className = `layout-divider layout-divider-${orientation}`;
  el.setAttribute("role", "separator");
  el.setAttribute("aria-orientation", orientation);

  const saved = Number(localStorage.getItem(storageKey));
  if (saved > 0) pane.style[property] = `${saved}px`;

  const sync = (): void => {
    el.hidden = pane.hidden;
  };
  new MutationObserver(sync).observe(pane, {
    attributes: true,
    attributeFilter: ["hidden"],
  });
  sync();

  el.addEventListener("pointerdown", (down) => {
    el.setPointerCapture(down.pointerId);
    const move = (event: PointerEvent): void => {
      pane.style[property] = `${sizeFor(event)}px`;
    };
    const up = (): void => {
      el.removeEventListener("pointermove", move);
      const size = vertical ? pane.offsetWidth : pane.offsetHeight;
      localStorage.setItem(storageKey, String(size));
    };
    el.addEventListener("pointermove", move);
    el.addEventListener("pointerup", up, { once: true });
  });
  return el;
}

export function createLayout(root: HTMLElement): Layout {
  root.classList.add("layout");
  const main = document.createElement("div");
  main.className = "layout-main";
  root.append(main);

  return {
    main,
    attachSide: (panel) => {
      const handle = divider(panel, "vertical", SIDE_KEY, (event) =>
        clamp(
          root.clientWidth - event.clientX,
          MIN_SIDE,
          root.clientWidth - MIN_MAIN,
        ),
      );
      root.append(handle, panel);
    },
    attachBottom: (pane, before) => {
      const handle = divider(pane, "horizontal", BOTTOM_KEY, (event) =>
        clamp(
          pane.getBoundingClientRect().bottom - event.clientY,
          MIN_PANE,
          main.clientHeight - MIN_PANE,
        ),
      );
      main.insertBefore(pane, before);
      main.insertBefore(handle, pane);
    },
  };
}
