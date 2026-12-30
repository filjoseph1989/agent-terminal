// The split panes' layout, saved in localStorage per launch folder so the next window
// opened there gets the same columns, sizes and folders back.

type Store = Pick<Storage, "getItem" | "setItem">;

export interface SavedPane {
  /** The shell's folder; a folder that's gone falls back to the launch folder. */
  cwd: string;
  /** Share of the column's height (flex-grow). */
  grow: number;
}

export interface SavedColumn {
  /** Share of the row's width while one or two columns share it (flex-grow). */
  grow: number;
  /** Width as a share of the view while the row slides (`--column`). */
  width: number;
  /** Top to bottom; never empty. */
  panes: SavedPane[];
}

export interface SavedLayout {
  /** Left to right; never empty. */
  columns: SavedColumn[];
  /** The active pane, counted column by column, top to bottom. */
  active: number;
}

/** More panes than anyone keeps open; caps what a damaged entry can start. */
const MAX_PANES = 32;

function isShare(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value) && value > 0;
}

function parsePane(raw: unknown): SavedPane | null {
  if (typeof raw !== "object" || raw === null) return null;
  const { cwd, grow } = raw as Record<string, unknown>;
  if (typeof cwd !== "string" || !cwd.startsWith("/") || !isShare(grow))
    return null;
  return { cwd, grow };
}

function parseColumn(raw: unknown): SavedColumn | null {
  if (typeof raw !== "object" || raw === null) return null;
  const { grow, width, panes } = raw as Record<string, unknown>;
  if (!isShare(grow) || !isShare(width) || width > 1) return null;
  if (!Array.isArray(panes) || panes.length === 0) return null;
  const parsed = panes.map(parsePane);
  if (parsed.some((pane) => pane === null)) return null;
  return { grow, width, panes: parsed as SavedPane[] };
}

/** Checks a saved entry; anything damaged or odd gives `null` (start with one pane). */
export function parseLayout(text: string | null): SavedLayout | null {
  if (text === null) return null;
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return null;
  }
  if (typeof raw !== "object" || raw === null) return null;
  const { columns, active } = raw as Record<string, unknown>;
  if (!Array.isArray(columns) || columns.length === 0) return null;
  const parsed = columns.map(parseColumn);
  if (parsed.some((column) => column === null)) return null;
  const layout = parsed as SavedColumn[];
  const count = paneCount(layout);
  if (count > MAX_PANES) return null;
  const index =
    typeof active === "number" &&
    Number.isInteger(active) &&
    active >= 0 &&
    active < count
      ? active
      : 0;
  return { columns: layout, active: index };
}

export function paneCount(columns: readonly SavedColumn[]): number {
  return columns.reduce((sum, column) => sum + column.panes.length, 0);
}

export class LayoutStore {
  constructor(
    private readonly store: Store,
    private readonly key: string,
  ) {}

  load(): SavedLayout | null {
    return parseLayout(this.store.getItem(this.key));
  }

  save(layout: SavedLayout): void {
    this.store.setItem(this.key, JSON.stringify(layout));
  }
}
