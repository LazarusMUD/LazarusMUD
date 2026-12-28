/**
 * SYS-platform-beta/v15-scrollback-search (owner s699: "scrollback search", Lazarus only): find words in everything the
 * terminal still holds. A plain search over the terminal's own buffer (no new dependency): case-insensitive, a line the
 * terminal wrapped counts as one line, so a match across the wrap is found. Pure; Terminal.tsx reads the buffer in.
 */

/** One screen row of the buffer, as the terminal holds it: its text and whether it continues the row above (a wrap). */
export interface BufferRow {
  text: string;
  wrapped: boolean;
}

/** A match: where it starts (buffer row, column) and how many cells it takes (it may run on into the next rows). */
export interface FindMatch {
  row: number;
  col: number;
  length: number;
}

/**
 * Every match of `query` in the rows, top to bottom; none for an empty query. `cols` is the terminal's width: a wrapped
 * row is always full, so an offset in the joined line maps back to (row, col) by it.
 */
export function findMatches(rows: readonly BufferRow[], cols: number, query: string): FindMatch[] {
  const q = query.toLowerCase();
  if (!q || cols < 1) return [];
  const out: FindMatch[] = [];
  for (let start = 0; start < rows.length; ) {
    let end = start + 1;
    while (end < rows.length && rows[end]!.wrapped) end++;
    // Every row but the last of a wrapped line is full width: pad it so offsets stay cell-true.
    const line = rows.slice(start, end).map((r, i, all) => (i < all.length - 1 ? r.text.padEnd(cols) : r.text)).join("").toLowerCase();
    for (let at = line.indexOf(q); at >= 0; at = line.indexOf(q, at + 1)) {
      out.push({ row: start + Math.floor(at / cols), col: at % cols, length: q.length });
    }
    start = end;
  }
  return out;
}

/** The match a Next (+1) or Previous (-1) press lands on, round at either end; -1 with no matches. */
export function stepMatch(current: number, count: number, dir: 1 | -1): number {
  if (count === 0) return -1;
  if (current < 0) return dir === 1 ? 0 : count - 1;
  return (current + dir + count) % count;
}

/** The match a new query starts on: the last one at or above `bottomRow` (the newest the player can see), else the last. */
export function startMatch(matches: readonly FindMatch[], bottomRow: number): number {
  for (let i = matches.length - 1; i >= 0; i--) if (matches[i]!.row <= bottomRow) return i;
  return matches.length - 1;
}

/** The count's words beside the box. */
export function matchLabel(current: number, count: number, query: string): string {
  if (!query) return "";
  if (count === 0) return "No matches";
  return `${current + 1} of ${count}`;
}

/** The row to scroll to so a match sits near the middle of a view `viewRows` tall. */
export const centreRow = (match: FindMatch, viewRows: number): number => Math.max(0, match.row - Math.floor(viewRows / 2));
