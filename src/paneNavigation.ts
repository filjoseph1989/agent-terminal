// Which split pane ⌥⌘ + arrow moves to, from the panes' positions on screen.

export type Direction = "left" | "right" | "up" | "down";

export interface Box {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

/** Arrow key names (`event.key`) to directions. */
export const ARROW_DIRECTIONS: Readonly<Record<string, Direction>> = {
  ArrowLeft: "left",
  ArrowRight: "right",
  ArrowUp: "up",
  ArrowDown: "down",
};

/** Room for the divider between two panes, in px. */
const SLACK = 8;

/** How much two ranges overlap; 0 or less when they don't. */
function overlap(a1: number, a2: number, b1: number, b2: number): number {
  return Math.min(a2, b2) - Math.max(a1, b1);
}

/**
 * Index of the box next to `boxes[from]` in `direction`: among those beyond its edge
 * that share part of its side, the closest, then the most overlapping. `null` when
 * there is none.
 */
export function neighbor(
  boxes: readonly Box[],
  from: number,
  direction: Direction,
): number | null {
  const a = boxes[from];
  if (!a) return null;
  const horizontal = direction === "left" || direction === "right";
  let best: { index: number; gap: number; shared: number } | null = null;
  for (const [index, b] of boxes.entries()) {
    if (index === from) continue;
    const gap = {
      left: a.left - b.right,
      right: b.left - a.right,
      up: a.top - b.bottom,
      down: b.top - a.bottom,
    }[direction];
    const shared = horizontal
      ? overlap(a.top, a.bottom, b.top, b.bottom)
      : overlap(a.left, a.right, b.left, b.right);
    if (gap < -SLACK || shared <= 0) continue;
    if (
      !best ||
      gap < best.gap - SLACK ||
      (Math.abs(gap - best.gap) <= SLACK && shared > best.shared)
    )
      best = { index, gap, shared };
  }
  return best?.index ?? null;
}
