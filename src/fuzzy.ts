// Fuzzy matching for the ⌘K palette: the query's letters must appear in order, and
// matches at word starts, in a row or in the file name rank higher.

export interface Match {
  score: number;
  /** Positions in the text that matched, for highlighting. */
  positions: number[];
}

const WORD_BREAK = /[\s/\\._\-:]/;

/** Scores `text` against `query` (case-insensitive), or `null` when it doesn't match. */
export function fuzzyMatch(query: string, text: string): Match | null {
  const needle = query.toLowerCase().replace(/\s+/g, "");
  if (!needle) return { score: 0, positions: [] };
  const nameStart = Math.max(text.lastIndexOf("/"), text.lastIndexOf("\\")) + 1;
  // Letters are taken as early as possible, so also try within the file name alone:
  // "rtr" should hit `router` in src/router.ts, not the r of src.
  const whole = matchFrom(needle, text, 0, nameStart);
  const name =
    nameStart > 0 ? matchFrom(needle, text, nameStart, nameStart) : null;
  if (!whole || !name) return whole ?? name;
  return name.score > whole.score ? name : whole;
}

function matchFrom(
  needle: string,
  text: string,
  start: number,
  nameStart: number,
): Match | null {
  const haystack = text.toLowerCase();
  const positions: number[] = [];
  let score = 0;
  let from = start;
  for (const char of needle) {
    const at = haystack.indexOf(char, from);
    if (at === -1) return null;
    const previous = positions.at(-1);
    if (previous !== undefined && at === previous + 1) score += 5;
    if (at === 0 || WORD_BREAK.test(text.charAt(at - 1))) score += 8;
    // A capital in camelCase (e.g. the L in PromptLine) also starts a word.
    else if (text.charAt(at) !== haystack.charAt(at)) score += 6;
    if (at >= nameStart) score += 3;
    score -= Math.min(at - from, 10) * 0.5;
    positions.push(at);
    from = at + 1;
  }
  // Between equal matches, the shorter text is the closer one.
  return { score: score - text.length * 0.05, positions };
}

/**
 * Items that match `query`, best first (input order when the query is empty). `boostOf`
 * adds to an item's score, e.g. to lift recently used ones.
 */
export function rank<T>(
  items: readonly T[],
  query: string,
  textOf: (item: T) => string,
  boostOf: (item: T) => number = () => 0,
): { item: T; match: Match }[] {
  const ranked: { item: T; match: Match; index: number; score: number }[] = [];
  items.forEach((item, index) => {
    const match = fuzzyMatch(query, textOf(item));
    if (match)
      ranked.push({ item, match, index, score: match.score + boostOf(item) });
  });
  if (query.trim())
    ranked.sort((a, b) => b.score - a.score || a.index - b.index);
  return ranked.map(({ item, match }) => ({ item, match }));
}
