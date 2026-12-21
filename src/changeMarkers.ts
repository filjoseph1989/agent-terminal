// CodeMirror extension that colors uncommitted changes: a gutter marker plus a faint
// background on added (green) and modified (yellow) lines, and a red marker where lines
// were deleted. Fed by `setChangeMarkers` with data from `git_markers`.
import {
  RangeSet,
  RangeSetBuilder,
  StateEffect,
  StateField,
  type Text,
} from "@codemirror/state";
import {
  Decoration,
  EditorView,
  gutter,
  GutterMarker,
  type DecorationSet,
} from "@codemirror/view";

import type { ChangeMarkers } from "./ipc";

export type Change = "added" | "modified" | "deleted";

/** Replaces the markers. `null` clears them (file not in a git repo). */
export const setChangeMarkers = StateEffect.define<ChangeMarkers | null>();

/** One change per line (1-based). Added and modified win over a deletion marker. */
export function lineChanges(
  markers: ChangeMarkers,
  lineCount: number,
): Map<number, Change> {
  const changes = new Map<number, Change>();
  const inRange = (line: number): boolean => line >= 1 && line <= lineCount;
  for (const after of markers.deletedAfter) {
    const line = Math.max(after, 1);
    if (inRange(line)) changes.set(line, "deleted");
  }
  for (const line of markers.modified)
    if (inRange(line)) changes.set(line, "modified");
  for (const line of markers.added)
    if (inRange(line)) changes.set(line, "added");
  return changes;
}

const SYMBOLS: Readonly<Record<Change, string>> = {
  added: "+",
  modified: "~",
  deleted: "▾",
};

class ChangeGutterMarker extends GutterMarker {
  constructor(readonly change: Change) {
    super();
  }

  override eq(other: GutterMarker): boolean {
    return other instanceof ChangeGutterMarker && other.change === this.change;
  }

  override toDOM(): Node {
    const el = document.createElement("span");
    el.className = `cm-change cm-change-${this.change}`;
    el.textContent = SYMBOLS[this.change];
    return el;
  }
}

const GUTTER_MARKERS: Readonly<Record<Change, GutterMarker>> = {
  added: new ChangeGutterMarker("added"),
  modified: new ChangeGutterMarker("modified"),
  deleted: new ChangeGutterMarker("deleted"),
};

const LINE_TINTS: Readonly<Partial<Record<Change, Decoration>>> = {
  added: Decoration.line({ class: "cm-line-added" }),
  modified: Decoration.line({ class: "cm-line-modified" }),
};

interface Painted {
  gutter: RangeSet<GutterMarker>;
  lines: DecorationSet;
}

const EMPTY: Painted = { gutter: RangeSet.empty, lines: Decoration.none };

function paint(doc: Text, markers: ChangeMarkers): Painted {
  const gutterBuilder = new RangeSetBuilder<GutterMarker>();
  const lineBuilder = new RangeSetBuilder<Decoration>();
  const changes = [...lineChanges(markers, doc.lines)].sort(
    ([a], [b]) => a - b,
  );
  for (const [line, change] of changes) {
    const { from } = doc.line(line);
    gutterBuilder.add(from, from, GUTTER_MARKERS[change]);
    const tint = LINE_TINTS[change];
    if (tint) lineBuilder.add(from, from, tint);
  }
  return { gutter: gutterBuilder.finish(), lines: lineBuilder.finish() };
}

const painted = StateField.define<Painted>({
  create: () => EMPTY,
  update(value, tr) {
    for (const effect of tr.effects) {
      if (effect.is(setChangeMarkers)) {
        return effect.value ? paint(tr.state.doc, effect.value) : EMPTY;
      }
    }
    return tr.docChanged ? EMPTY : value;
  },
  provide: (field) =>
    EditorView.decorations.from(field, (value) => value.lines),
});

export function changeMarkers() {
  return [
    painted,
    gutter({
      class: "cm-change-gutter",
      markers: (view) => view.state.field(painted).gutter,
    }),
  ];
}
