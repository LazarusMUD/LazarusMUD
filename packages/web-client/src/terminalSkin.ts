import type { Skin } from "./skins/types.js";

/** What the terminal reads from a skin: its colours and its font. */
export type TerminalLook = Pick<Skin, "xtermTheme" | "xtermFont">;

/** The part of xterm's `options` the skin sets. */
export interface LookOptions {
  theme?: unknown;
  fontFamily?: string;
  fontSize?: number;
}

function sameTheme(a: Record<string, unknown>, b: Record<string, unknown>): boolean {
  if (a === b) return true;
  const keys = Object.keys(a);
  if (keys.length !== Object.keys(b).length) return false;
  return keys.every((k) => a[k] === b[k]);
}

/**
 * vellum-terminal-font-flip: a new skin object with the same colours and font changes nothing. The book built its terminal skin
 * on every render, and each one set the font back to the skin's size (18 px) over the size the fit chose (14 px at 1440 wide),
 * then the fit shrank it again: two font changes per render, each making xterm re-measure every row (~150 layouts).
 *
 * So the colours are set only when one differs, and a new font (family or base size) goes to `refit`, which picks the size from
 * the container's width. Only when the terminal cannot be fitted yet (`canFit` false: not opened, or hidden at no size) is the
 * skin's own size set; the fit that runs once it is shown sizes it from there.
 * Returns the look now applied, to pass back as `prev` next time.
 */
export function applyTerminalLook(options: LookOptions, prev: TerminalLook | null, next: TerminalLook, canFit: boolean, refit: () => void): TerminalLook {
  if (!prev || !sameTheme(prev.xtermTheme, next.xtermTheme)) options.theme = next.xtermTheme;
  const font = next.xtermFont;
  if (lookFontChanged(prev, next)) {
    if (options.fontFamily !== font.family) options.fontFamily = font.family;
    if (canFit) refit();
    else if (options.fontSize !== font.size) options.fontSize = font.size;
  }
  return next;
}

/** Whether `applyTerminalLook` would set the font: the caller also refits once the webfont has loaded. */
export function lookFontChanged(prev: TerminalLook | null, next: TerminalLook): boolean {
  return !prev || prev.xtermFont.family !== next.xtermFont.family || prev.xtermFont.size !== next.xtermFont.size || prev.xtermFont.floor !== next.xtermFont.floor;
}
