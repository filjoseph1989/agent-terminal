// Read-only file viewer shown beside the terminal (`view <file>`).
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
      fontSize: "13px",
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

export class EditorPanel {
  readonly element = document.createElement("section");
  private readonly title = document.createElement("span");
  private readonly note = document.createElement("span");
  private readonly host = document.createElement("div");
  private readonly language = new Compartment();
  /** Holds the diff view while previewing a proposed edit. */
  private readonly diff = new Compartment();
  private readonly view: EditorView;
  private openPath: string | null = null;
  /** Bumped on every open, so a slow language load can't apply to a newer file. */
  private generation = 0;

  constructor(private readonly onClose: () => void) {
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

    this.host.className = "editor-host";
    this.element.append(header, this.host);
    this.view = new EditorView({
      parent: this.host,
      state: this.createState(""),
    });
  }

  get isOpen(): boolean {
    return !this.element.hidden;
  }

  /** Absolute path of the open file, or `null` when the panel is closed. */
  get path(): string | null {
    return this.openPath;
  }

  get isPreviewing(): boolean {
    return this.element.classList.contains("previewing");
  }

  async open(
    file: FileContents,
    markers: ChangeMarkers | null,
    line?: number,
  ): Promise<void> {
    const generation = this.show(file, file.text);
    this.view.dispatch({ effects: setChangeMarkers.of(markers) });
    this.note.textContent = file.plain ? "large file: highlighting off" : "";
    this.scrollToLine(line ?? 1);
    await this.loadLanguage(file, generation);
  }

  /**
   * Shows `proposed` (Claude's edit, not yet on disk) as a diff against `current`:
   * new lines highlighted, removed lines shown above them. Scrolls to the first change.
   */
  async preview(current: FileContents, proposed: string): Promise<void> {
    const generation = this.show(current, proposed);
    this.element.classList.add("previewing");
    this.note.textContent =
      "Claude's proposed edit · answer in the Claude pane";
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
  private show(file: FileContents, text: string): number {
    const generation = ++this.generation;
    this.view.setState(this.createState(text));
    this.element.classList.remove("previewing");
    this.title.textContent = file.display;
    this.title.title = file.path;
    this.openPath = file.path;
    this.element.hidden = false;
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

  /** Shows the file's latest text and markers, keeping the scroll position. */
  refresh(file: FileContents, markers: ChangeMarkers | null): void {
    const { doc } = this.view.state;
    const scrollTop = this.view.scrollDOM.scrollTop;
    const textChanged = doc.toString() !== file.text;
    this.view.dispatch({
      changes: textChanged
        ? { from: 0, to: doc.length, insert: file.text }
        : undefined,
      effects: setChangeMarkers.of(markers),
    });
    if (textChanged) {
      this.view.requestMeasure({
        read: () => null,
        write: () => {
          this.view.scrollDOM.scrollTop = scrollTop;
        },
      });
    }
    this.note.textContent = file.plain ? "large file: highlighting off" : "";
  }

  /** Marks the open file as gone, keeping its last contents visible. */
  markDeleted(): void {
    this.note.textContent = "deleted on disk";
  }

  close(): void {
    if (!this.isOpen) return;
    this.element.hidden = true;
    this.element.classList.remove("previewing");
    this.openPath = null;
    this.generation += 1;
    this.view.setState(this.createState(""));
    this.onClose();
  }

  private createState(text: string): EditorState {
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
      EditorState.readOnly.of(true),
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
      ]),
      theme,
    ];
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
