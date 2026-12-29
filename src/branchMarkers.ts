// CodeMirror extension for GitButler projects: a coloured bar in the gutter on each line
// an applied branch changed, one colour per branch (hover for its name). Fed by
// `setBranchLines` with data from `git_branch_lines`.
import {
  RangeSet,
  RangeSetBuilder,
  StateEffect,
  StateField,
  type Text,
} from "@codemirror/state";
import { gutter, GutterMarker } from "@codemirror/view";

import type { BranchLines } from "./ipc";

/** Replaces the branch bars. `null` or empty clears them. */
export const setBranchLines = StateEffect.define<
  readonly BranchLines[] | null
>();

/** Branch colours, readable on both themes and apart from the green / yellow / red change colours. */
const BRANCH_COLORS = [
  "#4c8dff",
  "#a371f7",
  "#2bb6a8",
  "#e05d9c",
  "#e8912d",
  "#7f8fa6",
] as const;

/** The colour of the `index`-th branch, in `git_branch_lines` order. */
export function branchColor(index: number): string {
  return BRANCH_COLORS[index % BRANCH_COLORS.length] ?? BRANCH_COLORS[0];
}

class BranchGutterMarker extends GutterMarker {
  constructor(
    readonly branch: string,
    readonly color: string,
  ) {
    super();
  }

  override eq(other: GutterMarker): boolean {
    return (
      other instanceof BranchGutterMarker &&
      other.branch === this.branch &&
      other.color === this.color
    );
  }

  override toDOM(): Node {
    const el = document.createElement("span");
    el.className = "cm-branch-bar";
    el.style.backgroundColor = this.color;
    el.title = this.branch;
    return el;
  }
}

/** One marker per line (1-based); lines past the end of `doc` are skipped. */
function paint(
  doc: Text,
  branches: readonly BranchLines[],
): RangeSet<GutterMarker> {
  const byLine = new Map<number, GutterMarker>();
  branches.forEach(({ branch, lines }, index) => {
    const marker = new BranchGutterMarker(branch, branchColor(index));
    for (const line of lines)
      if (line >= 1 && line <= doc.lines) byLine.set(line, marker);
  });
  const builder = new RangeSetBuilder<GutterMarker>();
  for (const [line, marker] of [...byLine].sort(([a], [b]) => a - b)) {
    const { from } = doc.line(line);
    builder.add(from, from, marker);
  }
  return builder.finish();
}

const bars = StateField.define<RangeSet<GutterMarker>>({
  create: () => RangeSet.empty,
  update(value, tr) {
    for (const effect of tr.effects)
      if (effect.is(setBranchLines))
        return effect.value
          ? paint(tr.state.doc, effect.value)
          : RangeSet.empty;
    // Edits move lines; the next refresh (after autosave) brings fresh data.
    return tr.docChanged ? RangeSet.empty : value;
  },
});

export function branchMarkers() {
  return [
    bars,
    gutter({
      class: "cm-branch-gutter",
      markers: (view) => view.state.field(bars),
    }),
  ];
}
