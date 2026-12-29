// File panel beside the terminal: read-only for `view`, editable for `edit`, and a diff
// for Claude's proposed edits.
import {
  defaultKeymap,
  history,
  historyKeymap,
  indentWithTab,
} from "@codemirror/commands";
import { getChunks, unifiedMergeView } from "@codemirror/merge";
import { highlightSelectionMatches, searchKeymap } from "@codemirror/search";
import { Compartment, EditorState, type Extension } from "@codemirror/state";
import {
  defaultHighlightStyle,
  LanguageDescription,
  syntaxHighlighting,
} from "@codemirror/language";
import { languages } from "@codemirror/language-data";
import { oneDarkHighlightStyle } from "@codemirror/theme-one-dark";
import {
  drawSelection,
  EditorView,
  highlightActiveLine,
  highlightActiveLineGutter,
  keymap,
  lineNumbers,
} from "@codemirror/view";

import { convertFileSrc } from "@tauri-apps/api/core";

import { appearance, onAppearance, type Theme } from "./appearance";
import { branchColor, branchMarkers, setBranchLines } from "./branchMarkers";
import { changeMarkers, setChangeMarkers } from "./changeMarkers";
import type { BranchLines, ChangeMarkers, FileContents } from "./ipc";
import {
  findHeading,
  linkTarget,
  MARKDOWN_FILE,
  renderMarkdown,
  type LinkTarget,
} from "./markdown";

/** Colours come from the CSS variables, so they follow the light or dark theme. */
const baseTheme = (dark: boolean): Extension =>
  EditorView.theme(
    {
      "&": { height: "100%", backgroundColor: "var(--bg)", color: "var(--fg)" },
      ".cm-scroller": {
        fontFamily: "var(--font-family)",
        fontSize: "var(--font-size)",
      },
      ".cm-gutters": {
        backgroundColor: "var(--bg)",
        color: "var(--fg-dim)",
        borderRight: "1px solid var(--border)",
      },
      ".cm-activeLine, .cm-activeLineGutter": {
        backgroundColor: "var(--active-line)",
      },
      "&.cm-focused": { outline: "none" },
      ".cm-cursor": { borderLeftColor: "var(--fg)" },
    },
    { dark },
  );

/** The editor's look and syntax colours for `theme`. */
function themeExtension(theme: Theme): Extension {
  const dark = theme === "dark";
  return [
    baseTheme(dark),
    syntaxHighlighting(dark ? oneDarkHighlightStyle : defaultHighlightStyle),
  ];
}

/** CodeMirror splits lines on `\r\n`, `\r` and `\n` and joins them with `\n`. */
function normalize(text: string): string {
  return text.replace(/\r\n?/g, "\n");
}

/** Edits are saved this long after the last keystroke. */
const AUTOSAVE_MS = 1000;

/** The first image on the clipboard of a paste event, if any. */
function pastedImage(event: ClipboardEvent): File | null {
  const files = Array.from(event.clipboardData?.files ?? []);
  return files.find((file) => file.type.startsWith("image/")) ?? null;
}

export interface EditorPanelOptions {
  onClose: () => void;
  /**
   * Saves `text` to `path`. `base` is the text the editor last saw on disk; when it is
   * `null` the user chose "Keep mine", so the save may overwrite whatever is there.
   */
  onSave: (path: string, text: string, base: string | null) => Promise<void>;
  /**
   * Saves an image pasted into the Markdown file at `path`, next to it. Resolves to the
   * image's file name, or `null` if it couldn't be saved (already reported).
   */
  onPasteImage: (path: string, image: File) => Promise<string | null>;
  /** A click on a web or file link in a rendered Markdown file. */
  onOpenLink: (target: Exclude<LinkTarget, { kind: "anchor" }>) => void;
  /** Reloads the file from disk, dropping unsaved edits. */
  onReload: (path: string) => void;
}

export class EditorPanel {
  readonly element = document.createElement("section");
  private readonly title = document.createElement("span");
  private readonly note = document.createElement("span");
  /** GitButler branches that changed the open file, with their colours. */
  private readonly branches = document.createElement("span");
  private readonly host = document.createElement("div");
  /** The rendered view of a Markdown file, shown instead of the editor. */
  private readonly rendered = document.createElement("article");
  /** Shows an image file instead of the editor. */
  private readonly picture = document.createElement("div");
  private readonly pictureImg = document.createElement("img");
  /** The image's size (or why it can't be shown), for the header note. */
  private pictureInfo = "";
  private readonly viewSwitch = document.createElement("div");
  private readonly previewButton = document.createElement("button");
  private readonly editButton = document.createElement("button");
  private rendering = false;
  private readonly banner = document.createElement("div");
  private readonly language = new Compartment();
  /** Holds the light or dark look, swapped when the theme changes. */
  private readonly look = new Compartment();
  /** Holds the diff view while previewing a proposed edit. */
  private readonly diff = new Compartment();
  private readonly view: EditorView;
  private openPath: string | null = null;
  private plain = false;
  /** The text on disk as the editor last saw it, exactly; `null` after "Keep mine". */
  private diskText: string | null = "";
  /** `diskText` with `\n` line breaks, as CodeMirror holds it, for spotting unsaved edits. */
  private diskLines = "";
  /** The file's own line break, used when saving so CRLF files stay CRLF. */
  private lineBreak = "\n";
  /** Set by a close attempt with unsaved edits; the next close discards them. */
  private discardArmed = false;
  /** Set when closing the window couldn't save the edits; the next window close goes ahead. */
  private quitArmed = false;
  /** Bumped on every open, so a slow language load can't apply to a newer file. */
  private generation = 0;
  private autosaveTimer: number | undefined;
  /** The save under way, if any; saves run one at a time. */
  private saving: Promise<void> | null = null;
  /** The text the save under way is writing, so its own file event isn't a conflict. */
  private savingText: string | null = null;

  constructor(private readonly options: EditorPanelOptions) {
    this.element.className = "editor-panel";
    this.element.hidden = true;

    const header = document.createElement("header");
    header.className = "editor-header";
    this.title.className = "editor-title";
    this.note.className = "editor-note";
    const close = document.createElement("button");
    close.className = "editor-close";
    close.type = "button";
    close.title = "Close (Esc)";
    close.textContent = "×";
    close.addEventListener("click", () => {
      this.close();
    });
    this.viewSwitch.className = "editor-switch";
    this.viewSwitch.setAttribute("role", "group");
    this.viewSwitch.ariaLabel = "View";
    for (const [button, label, render] of [
      [this.previewButton, "Preview", true],
      [this.editButton, "Edit", false],
    ] as const) {
      button.type = "button";
      button.textContent = label;
      button.addEventListener("click", () => {
        this.setRendering(render);
      });
    }
    this.viewSwitch.append(this.previewButton, this.editButton);
    this.branches.className = "editor-branches";
    this.branches.hidden = true;
    header.append(this.title, this.viewSwitch, this.note, this.branches, close);

    this.banner.className = "editor-banner";
    this.banner.hidden = true;
    const message = document.createElement("span");
    message.textContent = "Changed on disk while you have unsaved edits.";
    const reload = this.bannerButton("Reload", () => {
      if (this.openPath) this.options.onReload(this.openPath);
    });
    const keep = this.bannerButton("Keep mine", () => {
      this.diskText = null;
      this.banner.hidden = true;
      this.updateNote();
      void this.save();
    });
    this.banner.append(message, reload, keep);

    this.host.className = "editor-host";
    this.rendered.className = "markdown-body";
    this.rendered.tabIndex = -1;
    this.rendered.hidden = true;
    this.rendered.addEventListener("click", (event) => {
      this.onRenderedClick(event);
    });
    this.rendered.addEventListener("keydown", (event) => {
      if (event.key === "Escape") this.close();
    });
    this.picture.className = "editor-picture";
    this.picture.tabIndex = -1;
    this.picture.hidden = true;
    this.picture.append(this.pictureImg);
    this.picture.addEventListener("keydown", (event) => {
      if (event.key === "Escape") this.close();
    });
    this.pictureImg.alt = "";
    this.pictureImg.addEventListener("load", () => {
      const { naturalWidth: w, naturalHeight: h } = this.pictureImg;
      this.pictureInfo = w && h ? `${w} × ${h}` : "";
      this.updateNote();
    });
    this.pictureImg.addEventListener("error", () => {
      if (!this.pictureImg.getAttribute("src")) return;
      this.pictureInfo =
        "can't show this image (only images in your home folder)";
      this.updateNote();
    });
    this.element.append(
      header,
      this.banner,
      this.host,
      this.rendered,
      this.picture,
    );
    this.view = new EditorView({
      parent: this.host,
      state: this.createState("", false),
    });
    onAppearance(({ theme }) => {
      this.view.dispatch({
        effects: this.look.reconfigure(themeExtension(theme)),
      });
    });
    // Switching to another app is a natural moment to have everything on disk.
    window.addEventListener("blur", () => {
      void this.flush();
    });
  }

  get isOpen(): boolean {
    return !this.element.hidden;
  }

  /** Absolute path of the open file, or `null` when the panel is closed. */
  get path(): string | null {
    return this.openPath;
  }

  /** True when the editor has edits that aren't saved. */
  get isDirty(): boolean {
    return this.element.classList.contains("dirty");
  }

  get isPreviewing(): boolean {
    return this.element.classList.contains("previewing");
  }

  /** The open file's folder, for resolving its relative links. */
  private get folder(): string {
    const path = this.openPath ?? "";
    return path.slice(0, path.lastIndexOf("/")) || "/";
  }

  private get isEditable(): boolean {
    return this.element.classList.contains("editable");
  }

  /**
   * Saves unsaved edits now, unless the conflict banner is waiting for an answer.
   * Resolves once they're on disk, or the save failed (the edits then stay unsaved).
   */
  async flush(): Promise<void> {
    if (this.banner.hidden) await this.save();
  }

  /**
   * Called before the window closes: saves unsaved edits. Resolves false (keep the window
   * open) if they couldn't be saved, warning in the panel; the next call returns true.
   */
  async prepareToClose(): Promise<boolean> {
    if (!this.isDirty || this.quitArmed) return true;
    await this.flush();
    if (!this.isDirty) return true;
    this.quitArmed = true;
    this.updateNote();
    return false;
  }

  /**
   * GitButler branch colours for the open file at `path`: a bar on each line a branch
   * changed, and a legend in the header. Ignored if another file is open by now.
   */
  setBranches(path: string, branches: readonly BranchLines[] | null): void {
    if (path !== this.openPath) return;
    this.view.dispatch({ effects: setBranchLines.of(branches) });
    const items = (branches ?? []).map(({ branch }, index) => {
      const item = document.createElement("span");
      item.className = "editor-branch";
      item.style.setProperty("--branch-color", branchColor(index));
      item.textContent = branch;
      return item;
    });
    this.branches.replaceChildren(...items);
    this.branches.hidden = items.length === 0;
  }

  /** Shows `file`, editable when `editable` (for `edit`), scrolled to `line`. */
  async open(
    file: FileContents,
    markers: ChangeMarkers | null,
    { line, editable = false }: { line?: number; editable?: boolean } = {},
  ): Promise<void> {
    const generation = this.show(file, file.text, editable && !file.image);
    if (file.image) {
      this.viewSwitch.hidden = true;
      this.showPicture(file.path);
      return;
    }
    this.hidePicture();
    this.view.dispatch({ effects: setChangeMarkers.of(markers) });
    this.scrollToLine(line ?? 1);
    // Markdown opens rendered, unless a line was asked for (that's about the source).
    const markdown = MARKDOWN_FILE.test(file.path);
    this.viewSwitch.hidden = !markdown;
    this.editButton.textContent = editable ? "Edit" : "Source";
    this.setRendering(markdown && line === undefined);
    await this.loadLanguage(file, generation);
  }

  /**
   * Shows `proposed` (Claude's edit, not yet on disk) as a diff against `current`:
   * new lines highlighted, removed lines shown above them. Scrolls to the first change.
   */
  async preview(current: FileContents, proposed: string): Promise<void> {
    const generation = this.show(current, proposed, false);
    this.viewSwitch.hidden = true;
    this.setRendering(false);
    this.element.classList.add("previewing");
    this.updateNote();
    this.view.dispatch({
      effects: this.diff.reconfigure(
        unifiedMergeView({
          original: current.text,
          mergeControls: false,
          gutter: true,
        }),
      ),
    });
    // The diff is computed when the view next updates; scroll once it exists.
    requestAnimationFrame(() => {
      if (generation === this.generation) this.scrollToFirstChange();
    });
    await this.loadLanguage(current, generation);
  }

  /** Puts `text` in the panel for `file` and shows it. Returns the new generation. */
  private show(file: FileContents, text: string, editable: boolean): number {
    const generation = ++this.generation;
    this.view.setState(this.createState(text, editable));
    this.setDisk(file.text);
    this.lineBreak = file.text.includes("\r\n") ? "\r\n" : "\n";
    this.discardArmed = false;
    this.quitArmed = false;
    this.banner.hidden = true;
    this.element.classList.remove("previewing", "dirty");
    this.element.classList.toggle("editable", editable);
    this.plain = file.plain;
    this.title.textContent = file.display;
    this.title.title = file.path;
    this.openPath = file.path;
    this.branches.replaceChildren();
    this.branches.hidden = true;
    this.element.hidden = false;
    this.updateNote();
    return generation;
  }

  private async loadLanguage(
    file: FileContents,
    generation: number,
  ): Promise<void> {
    if (file.plain) return;
    const description = LanguageDescription.matchFilename(languages, file.path);
    if (!description) return;
    const support = await description.load();
    if (generation === this.generation) {
      this.view.dispatch({ effects: this.language.reconfigure(support) });
    }
  }

  private scrollToFirstChange(): void {
    const first = getChunks(this.view.state)?.chunks[0];
    if (!first) return;
    this.view.dispatch({
      selection: { anchor: first.fromB },
      effects: EditorView.scrollIntoView(first.fromB, { y: "center" }),
    });
  }

  /**
   * Shows the file's latest text and markers, keeping the scroll position. With unsaved
   * edits the text is left alone: a real change on disk shows the conflict banner instead.
   */
  refresh(file: FileContents, markers: ChangeMarkers | null): void {
    if (file.image) {
      this.showPicture(file.path);
      return;
    }
    this.plain = file.plain;
    if (this.isDirty) {
      // Our own save landing; `markSaved` follows when it finishes.
      if (file.text === this.savingText) return;
      if (this.matchesDoc(normalize(file.text))) {
        // Disk now matches the edits (e.g. saved elsewhere): nothing is unsaved anymore.
        this.markSaved(file.text);
      } else if (this.diskText !== null && file.text !== this.diskText) {
        this.setDisk(file.text);
        this.banner.hidden = false;
      }
      return;
    }
    this.setDisk(file.text);
    const { doc } = this.view.state;
    const scrollTop = this.view.scrollDOM.scrollTop;
    const textChanged = !this.matchesDoc(this.diskLines);
    this.view.dispatch({
      changes: textChanged
        ? { from: 0, to: doc.length, insert: file.text }
        : undefined,
      effects: setChangeMarkers.of(markers),
    });
    // Replacing the text isn't an edit, so it mustn't count as unsaved.
    this.setDirty(false);
    if (textChanged) {
      this.view.requestMeasure({
        read: () => null,
        write: () => {
          this.view.scrollDOM.scrollTop = scrollTop;
        },
      });
      if (this.rendering) this.render();
    }
    this.updateNote();
  }

  /** Records a successful save of `text`. */
  markSaved(text: string): void {
    this.setDisk(text);
    this.banner.hidden = true;
    this.setDirty(!this.matchesDoc(this.diskLines));
  }

  private setDisk(text: string): void {
    this.diskText = text;
    this.diskLines = normalize(text);
  }

  /** Whether the editor's text equals `lines` (which uses `\n` line breaks). */
  private matchesDoc(lines: string): boolean {
    const { doc } = this.view.state;
    // Length first: a cheap answer for almost every keystroke.
    return doc.length === lines.length && doc.toString() === lines;
  }

  /** Shows the conflict banner (a save found the file changed on disk). */
  showConflict(): void {
    this.banner.hidden = false;
  }

  /** Marks the open file as gone, keeping its last contents visible. */
  markDeleted(): void {
    this.note.textContent = "deleted on disk";
  }

  /**
   * Closes the panel, saving unsaved edits first. If they can't be saved (a conflict or
   * an error) the first call only warns; a second call (or `discard`) throws them away.
   */
  close({ discard = false }: { discard?: boolean } = {}): void {
    if (!this.isOpen) return;
    if (this.isDirty && !discard && !this.discardArmed) {
      const generation = this.generation;
      void this.flush().then(() => {
        if (generation !== this.generation) return;
        if (this.isDirty) {
          this.discardArmed = true;
          this.updateNote();
        } else {
          this.close();
        }
      });
      return;
    }
    window.clearTimeout(this.autosaveTimer);
    this.rendering = false;
    this.rendered.hidden = true;
    this.rendered.replaceChildren();
    this.hidePicture();
    this.element.hidden = true;
    this.element.classList.remove("previewing", "dirty", "editable");
    this.banner.hidden = true;
    this.openPath = null;
    this.generation += 1;
    this.view.setState(this.createState("", false));
    this.options.onClose();
  }

  /** Saves the edits (⌘S, autosave, closing), after any save already under way. */
  private async save(): Promise<void> {
    window.clearTimeout(this.autosaveTimer);
    while (this.saving) await this.saving;
    const path = this.openPath;
    if (!path || !this.isEditable || !this.isDirty) return;
    const { doc } = this.view.state;
    const text = doc.sliceString(0, doc.length, this.lineBreak);
    this.savingText = text;
    this.saving = this.options.onSave(path, text, this.diskText).finally(() => {
      this.saving = null;
      this.savingText = null;
    });
    await this.saving;
  }

  private scheduleSave(): void {
    window.clearTimeout(this.autosaveTimer);
    this.autosaveTimer = window.setTimeout(() => {
      void this.flush();
    }, AUTOSAVE_MS);
  }

  /** Shows the image at `path` in place of the editor (again after it changed on disk). */
  private showPicture(path: string): void {
    this.rendering = false;
    this.rendered.hidden = true;
    this.host.hidden = true;
    this.picture.hidden = false;
    // The query makes a changed file load again instead of coming from the cache.
    this.pictureImg.src = `${convertFileSrc(path)}?v=${Date.now()}`;
    this.picture.focus();
  }

  /** Back to the editor (a text file opened, or the panel closed). */
  private hidePicture(): void {
    this.picture.hidden = true;
    this.pictureImg.removeAttribute("src");
    this.pictureInfo = "";
    this.host.hidden = false;
  }

  /** Shows the rendered Markdown (`true`) or the editor (`false`). */
  private setRendering(rendering: boolean): void {
    this.rendering = rendering;
    this.rendered.hidden = !rendering;
    this.host.hidden = rendering;
    this.previewButton.ariaPressed = String(rendering);
    this.editButton.ariaPressed = String(!rendering);
    if (rendering) {
      this.render();
      this.rendered.focus();
    } else if (this.isOpen) {
      // CodeMirror can't measure while hidden.
      this.view.requestMeasure();
      if (this.isEditable) this.view.focus();
    }
  }

  /** Renders the editor's current text, unsaved edits included, keeping the scroll. */
  private render(): void {
    const { doc } = this.view.state;
    const scrollTop = this.rendered.scrollTop;
    this.rendered.replaceChildren(renderMarkdown(doc.toString(), this.folder));
    this.rendered.scrollTop = scrollTop;
  }

  /** Links in rendered Markdown never navigate the app's page; the app opens them. */
  private onRenderedClick(event: MouseEvent): void {
    const link =
      event.target instanceof Element ? event.target.closest("a[href]") : null;
    if (!link) return;
    event.preventDefault();
    const target = linkTarget(link.getAttribute("href") ?? "", this.folder);
    if (target?.kind === "anchor")
      findHeading(this.rendered, target.id)?.scrollIntoView();
    else if (target) this.options.onOpenLink(target);
  }

  /** Saves a pasted image next to the Markdown file and links it at the cursor. */
  private async pasteImage(image: File): Promise<void> {
    const path = this.openPath;
    if (!path) return;
    const generation = this.generation;
    const name = await this.options.onPasteImage(path, image);
    if (!name || generation !== this.generation) return;
    this.view.dispatch(
      this.view.state.replaceSelection(`![alt text](${name})`),
    );
    this.view.focus();
  }

  private setDirty(dirty: boolean): void {
    if (dirty === this.isDirty) return;
    this.element.classList.toggle("dirty", dirty);
    if (!dirty) {
      this.discardArmed = false;
      this.quitArmed = false;
    }
    this.updateNote();
  }

  private updateNote(): void {
    let note = "";
    if (this.isPreviewing)
      note = "Claude's proposed edit · answer in the Claude pane";
    else if (this.quitArmed)
      note = "Not saved: close again to discard, ⌘S to retry";
    else if (this.discardArmed)
      note = "Not saved: Esc again to discard, ⌘S to retry";
    else if (this.diskText === null) note = "⌘S overwrites the file on disk";
    else if (this.pictureInfo) note = this.pictureInfo;
    else if (this.plain) note = "large file: highlighting off";
    this.note.textContent = note;
    this.note.classList.toggle(
      "warning",
      this.discardArmed || this.quitArmed || this.diskText === null,
    );
  }

  private bannerButton(label: string, onClick: () => void): HTMLButtonElement {
    const button = document.createElement("button");
    button.type = "button";
    button.textContent = label;
    button.addEventListener("click", onClick);
    return button;
  }

  private createState(text: string, editable: boolean): EditorState {
    const extensions: Extension[] = [
      branchMarkers(),
      lineNumbers(),
      changeMarkers(),
      highlightActiveLine(),
      highlightActiveLineGutter(),
      drawSelection(),
      highlightSelectionMatches(),
      this.look.of(themeExtension(appearance().theme)),
      this.language.of([]),
      this.diff.of([]),
      EditorState.readOnly.of(!editable),
      // Search's Escape closes its panel first; ours runs when there's nothing else to close.
      keymap.of([
        ...searchKeymap,
        {
          key: "Escape",
          run: () => {
            this.close();
            return true;
          },
        },
        {
          key: "Mod-s",
          preventDefault: true,
          run: () => {
            void this.save();
            return true;
          },
        },
      ]),
    ];
    if (editable) {
      extensions.push(
        history(),
        keymap.of([...defaultKeymap, ...historyKeymap, indentWithTab]),
        EditorView.updateListener.of((update) => {
          if (update.docChanged) {
            this.discardArmed = false;
            this.setDirty(
              this.diskText === null || !this.matchesDoc(this.diskLines),
            );
            if (this.isDirty) this.scheduleSave();
          }
        }),
        EditorView.domEventHandlers({
          paste: (event) => {
            const image = pastedImage(event);
            if (!image || !MARKDOWN_FILE.test(this.openPath ?? ""))
              return false;
            event.preventDefault();
            void this.pasteImage(image);
            return true;
          },
        }),
      );
    }
    return EditorState.create({ doc: text, extensions });
  }

  private scrollToLine(line: number): void {
    const { doc } = this.view.state;
    const target = doc.line(Math.min(Math.max(line, 1), doc.lines));
    this.view.dispatch({
      selection: { anchor: target.from },
      effects: EditorView.scrollIntoView(target.from, {
        y: line > 1 ? "center" : "start",
      }),
    });
  }
}
