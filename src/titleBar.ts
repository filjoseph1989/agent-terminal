// The window's title bar, drawn by the page under the native window buttons (the window
// uses an overlay title bar, see window.rs). Dragging it moves the window; a double-click
// zooms it, like a native title bar.

const DRAG_REGION = "data-tauri-drag-region";

export class TitleBar {
  readonly element = document.createElement("header");
  private readonly info = document.createElement("span");

  constructor(title: string) {
    this.element.className = "titlebar";
    const name = document.createElement("span");
    name.className = "titlebar-title";
    name.textContent = title;
    this.info.className = "titlebar-info";
    this.element.append(name, this.info);
    // The attribute only applies to the element it's on, so every part needs it.
    for (const el of [this.element, name, this.info])
      el.setAttribute(DRAG_REGION, "");
  }

  /** Adds a small button at the right end (not a drag region, so clicks reach it). */
  addButton(label: string, hint: string, onClick: () => void): void {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "titlebar-button";
    button.textContent = label;
    button.title = hint;
    button.addEventListener("click", onClick);
    this.element.append(button);
  }

  /** Text on the right, e.g. `~/project · 3 folders, 5 files`. */
  setInfo(text: string): void {
    this.info.textContent = text;
    this.info.title = text;
  }
}
