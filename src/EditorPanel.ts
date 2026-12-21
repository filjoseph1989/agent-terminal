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
import { LanguageDescription, syntaxHighlighting } from "@codemirror/language";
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

import { changeMarkers, setChangeMarkers } from "./changeMarkers";
import type { ChangeMarkers, FileContents } from "./ipc";

const theme = EditorView.theme(
  {
    "&": { height: "100%", backgroundColor: "var(--bg)", color: "var(--fg)" },
    ".cm-scroller": {
      fontFamily: '"JetBrains Mono", Menlo, monospace',
      fontSize: "var(--font-size)",
    },
    ".cm-gutters": {
      backgroundColor: "var(--bg)",
      color: "var(--fg-dim)",
      borderRight: "1px solid var(--border)",
    },
    ".cm-activeLine, .cm-activeLineGutter": { backgroundColor: "#ffffff08" },
    "&.cm-focused": { outline: "none" },
    ".cm-cursor": { borderLeftColor: "var(--fg)" },
  },
  { dark: true },
);

/** CodeMirror splits lines on `\r\n`, `\r` and `\n` and joins them with `\n`. */
function normalize(text: string): string {
  return text.replace(/\r\n?/g, "\n");
}

export interface EditorPanelOptions {
  onClose: () => void;
  /**
   * Saves `text` to `path`. `base` is the text the editor last saw on disk; when it is
   * `null` the user chose "Keep mine", so the save may overwrite whatever is there.
   */
  onSave: (path: string, text: string, base: string | null) => void;
  /** Reloads the file from disk, dropping unsaved edits. */
  onReload: (path: string) => void;
}

export class EditorPanel {
  readonly element = document.createElement("section");
  private readonly title = document.createElement("span");
  private readonly note = document.createElement("span");
  private readonly host = document.createElement("div");
  private readonly banner = document.createElement("div");
  private readonly language = new Compartment();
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
  /** Bumped on every open, so a slow language load can't apply to a newer file. */
  private generation = 0;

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
    header.append(this.title, this.note, close);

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
    });
    this.banner.append(message, reload, keep);

    this.host.className = "editor-host";
    this.element.append(header, this.banner, this.host);
    this.view = new EditorView({
      parent: this.host,
      state: this.createState("", false),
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

  /** Shows `file`, editable when `editable` (for `edit`), scrolled to `line`. */
  async open(
    file: FileContents,
    markers: ChangeMarkers | null,
    { line, editable = false }: { line?: number; editable?: boolean } = {},
  ): Promise<void> {
    const generation = this.show(file, file.text, editable);
    this.view.dispatch({ effects: setChangeMarkers.of(markers) });
    this.scrollToLine(line ?? 1);
    if (editable) this.view.focus();
    await this.loadLanguage(file, generation);
  }

  /**
   * Shows `proposed` (Claude's edit, not yet on disk) as a diff against `current`:
   * new lines highlighted, removed lines shown above them. Scrolls to the first change.
   */
  async preview(current: FileContents, proposed: string): Promise<void> {
    const generation = this.show(current, proposed, false);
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
    this.banner.hidden = true;
    this.element.classList.remove("previewing", "dirty");
    this.element.classList.toggle("editable", editable);
    this.plain = file.plain;
    this.title.textContent = file.display;
    this.title.title = file.path;
    this.openPath = file.path;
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
    this.plain = file.plain;
    if (this.isDirty) {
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
   * Closes the panel. With unsaved edits the first call only warns; a second call (or
   * `discard`) throws the edits away.
   */
  close({ discard = false }: { discard?: boolean } = {}): void {
    if (!this.isOpen) return;
    if (this.isDirty && !discard && !this.discardArmed) {
      this.discardArmed = true;
      this.updateNote();
      return;
    }
    this.element.hidden = true;
    this.element.classList.remove("previewing", "dirty", "editable");
    this.banner.hidden = true;
    this.openPath = null;
    this.generation += 1;
    this.view.setState(this.createState("", false));
    this.options.onClose();
  }

  private save(): void {
    if (!this.openPath || !this.element.classList.contains("editable")) return;
    const { doc } = this.view.state;
    const text = doc.sliceString(0, doc.length, this.lineBreak);
    this.options.onSave(this.openPath, text, this.diskText);
  }

  private setDirty(dirty: boolean): void {
    if (dirty === this.isDirty) return;
    this.element.classList.toggle("dirty", dirty);
    if (!dirty) this.discardArmed = false;
    this.updateNote();
  }

  private updateNote(): void {
    let note = "";
    if (this.isPreviewing)
      note = "Claude's proposed edit · answer in the Claude pane";
    else if (this.discardArmed)
      note = "Unsaved edits: Esc again to discard, ⌘S to save";
    else if (this.diskText === null) note = "⌘S overwrites the file on disk";
    else if (this.plain) note = "large file: highlighting off";
    this.note.textContent = note;
    this.note.classList.toggle(
      "warning",
      this.discardArmed || this.diskText === null,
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
      lineNumbers(),
      changeMarkers(),
      highlightActiveLine(),
      highlightActiveLineGutter(),
      drawSelection(),
      highlightSelectionMatches(),
      syntaxHighlighting(oneDarkHighlightStyle),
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
            this.save();
            return true;
          },
        },
      ]),
      theme,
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
          }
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
