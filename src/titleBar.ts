// The window's title bar, drawn by the page under the native window buttons (the window
// uses an overlay title bar, see window.rs). Dragging it moves the window; a double-click
// zooms it, like a native title bar.

const DRAG_REGION = "data-tauri-drag-region";
const SVG_NS = "http://www.w3.org/2000/svg";

export class TitleBar {
  readonly element = document.createElement("header");
  private readonly info = document.createElement("span");
  private readonly path = document.createElement("span");
  private readonly detail = document.createElement("span");

  constructor(title: string) {
    this.element.className = "titlebar";
    const name = document.createElement("span");
    name.className = "titlebar-title";
    name.textContent = title;
    const info = this.info;
    info.className = "titlebar-info";
    this.path.className = "titlebar-path";
    this.detail.className = "titlebar-detail";
    info.append(this.path, this.detail);
    this.element.append(name, info);
    // The attribute only applies to the element it's on, so every part needs it.
    for (const el of [this.element, name, info, this.path, this.detail])
      el.setAttribute(DRAG_REGION, "");
  }

  /**
   * Adds a small button at the right end (not a drag region, so clicks reach it).
   * `icon` is SVG path data on a 16×16 grid, drawn as a 1.5px stroke.
   */
  addButton(
    label: string,
    hint: string,
    icon: readonly string[],
    onClick: () => void,
  ): void {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "titlebar-button";
    button.title = hint;
    const text = document.createElement("span");
    text.textContent = label;
    button.append(strokeIcon(icon), text);
    button.addEventListener("click", onClick);
    this.element.append(button);
  }

  /**
   * The folder on the right, e.g. `~/project`, with an optional fainter note after it,
   * e.g. `3 folders, 5 files`. A long path is cut from the start so the folder's own
   * name stays visible.
   */
  setInfo(path: string, detail = ""): void {
    // The inner span keeps the path left-to-right inside the right-to-left box that
    // puts the ellipsis at the start.
    const text = document.createElement("span");
    text.dir = "ltr";
    text.textContent = path;
    this.path.replaceChildren(text);
    this.detail.textContent = detail;
    this.detail.hidden = !detail;
    this.info.title = detail ? `${path} · ${detail}` : path;
  }
}

function strokeIcon(paths: readonly string[]): SVGSVGElement {
  const svg = document.createElementNS(SVG_NS, "svg");
  svg.setAttribute("viewBox", "0 0 16 16");
  svg.setAttribute("aria-hidden", "true");
  svg.classList.add("titlebar-icon");
  for (const d of paths) {
    const path = document.createElementNS(SVG_NS, "path");
    path.setAttribute("d", d);
    svg.append(path);
  }
  return svg;
}
