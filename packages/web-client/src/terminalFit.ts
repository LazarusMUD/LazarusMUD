/** The terminal's width rule (Terminal.tsx's own fit). */

/** The smallest font the desktop fit shrinks to; below it the text re-wraps to fewer columns instead (owner s320). */
// cap: budget desktop text floor of 11 px (owner s320): below it the terminal re-wraps to fewer columns instead of shrinking
export const MIN_DESKTOP_FONT = 11;

/**
 * The smallest type a table that squeezing cannot fit is drawn in (owner pick s812, stream/tableSqueeze.ts); a table that
 * would need less wraps as before.
 */
// Real tables at Original's 40 columns need 10.2 px (a shop list with a row marked as not usable by you) to 13.3 px (spells);
// cap: measured s812 the stat sheet and who need 10.9 px at 40 columns; 10 px holds all four, a wider table wraps as before
export const MIN_TABLE_FONT = 10;

let measureCtx: CanvasRenderingContext2D | null | undefined;
/** One character's width of `family` per pixel of font size (0 where it can't be measured). */
export function fontEm(family: string): number {
  if (typeof document === "undefined") return 0;
  measureCtx ??= document.createElement("canvas").getContext("2d");
  if (!measureCtx) return 0;
  measureCtx.font = `100px ${family}`;
  const em = measureCtx.measureText("W".repeat(10)).width / 1000;
  return em > 0 ? em : 0;
}

/**
 * SYS-platform-beta/phone-terminal-phantom-scrollbar: the width the terminal's scrollbar really takes, `offsetWidth -
 * clientWidth` of xterm's viewport. A phone's overlay scrollbar takes none; xterm 5.5 reads that 0 as "unmeasured" and
 * reserves 15 px, two columns a phone never draws.
 */
export function drawnScrollBar(viewport: { offsetWidth: number; clientWidth: number } | null | undefined): number {
  if (!viewport) return 0;
  return Math.max(0, viewport.offsetWidth - viewport.clientWidth);
}
