/**
 * SYS-platform-beta/classic-pack-bottom-half-row (owner pick m, s727): the classic Pack in the bottom row shows whole item rows
 * only. Its list's height snaps down to the rows that fit (modules/controls.tsx `PackRows`).
 */

/** Whole rows that fit in `space` px, rows `rowHeight` px tall and `gap` px apart, never fewer than 1. */
export function wholeRows(space: number, rowHeight: number, gap: number): number {
  if (rowHeight <= 0) return 1;
  return Math.max(1, Math.floor((space + gap) / (rowHeight + gap)));
}
