// Two-column layout: terminal + prompt line on the left, a resizable side panel on the right.

const WIDTH_KEY = "layout:panelWidth";
const MIN_PANEL = 260;
const MIN_MAIN = 320;

export interface Layout {
  /** Left column, for the terminal and prompt line. */
  main: HTMLElement;
  /** Puts `panel` on the right, with a draggable divider. */
  attachPanel: (panel: HTMLElement) => void;
}

export function createLayout(root: HTMLElement): Layout {
  root.classList.add("layout");
  const main = document.createElement("div");
  main.className = "layout-main";
  const divider = document.createElement("div");
  divider.className = "layout-divider";
  divider.setAttribute("role", "separator");
  divider.setAttribute("aria-orientation", "vertical");
  root.append(main, divider);

  const attachPanel = (panel: HTMLElement): void => {
    root.append(panel);
    const saved = Number(localStorage.getItem(WIDTH_KEY));
    if (saved > 0) panel.style.width = `${saved}px`;

    // The divider only shows while the panel does.
    const sync = (): void => {
      divider.hidden = panel.hidden;
    };
    new MutationObserver(sync).observe(panel, {
      attributes: true,
      attributeFilter: ["hidden"],
    });
    sync();

    divider.addEventListener("pointerdown", (down) => {
      divider.setPointerCapture(down.pointerId);
      const move = (event: PointerEvent): void => {
        const max = root.clientWidth - MIN_MAIN;
        const width = Math.min(
          Math.max(root.clientWidth - event.clientX, MIN_PANEL),
          max,
        );
        panel.style.width = `${width}px`;
      };
      const up = (): void => {
        divider.removeEventListener("pointermove", move);
        localStorage.setItem(WIDTH_KEY, String(panel.offsetWidth));
      };
      divider.addEventListener("pointermove", move);
      divider.addEventListener("pointerup", up, { once: true });
    });
  };

  return { main, attachPanel };
}
