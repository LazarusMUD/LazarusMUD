import type { MarginCell } from "./margin.js";

/**
 * vellum-margin-per-frame: what the margin shows (one cell per visible row, the rows' offset and height), and when it has to
 * look again. A rendered xterm frame only changes the text, so it reads the buffer and nothing else; the boxes' places are read
 * (a forced layout each) only after a box changed size or the terminal resized, the only times the rows can have moved. A paint
 * that shows the same thing keeps the old object, so React skips the margin's render.
 */
export interface MarginPaint {
  cells: MarginCell[];
  top: number;
  height: number;
}

export interface MarginGeometry {
  top: number;
  height: number;
}

export const EMPTY_PAINT: MarginPaint = { cells: [], top: 0, height: 0 };

function sameCell(a: MarginCell, b: MarginCell): boolean {
  if (a.mark !== b.mark) return false;
  if (a.figure === b.figure) return true;
  return !!a.figure && !!b.figure && a.figure.kind === b.figure.kind && a.figure.text === b.figure.text;
}

export function samePaint(a: MarginPaint, b: MarginPaint): boolean {
  if (a.top !== b.top || a.height !== b.height || a.cells.length !== b.cells.length) return false;
  for (let i = 0; i < a.cells.length; i++) if (!sameCell(a.cells[i]!, b.cells[i]!)) return false;
  return true;
}

export interface MarginPainter {
  /** The next paint reads the boxes again (a box changed size, the terminal resized, or the margin first mounts). */
  moved(): void;
  /** The paint for this frame: `prev` itself when nothing it shows changed. */
  paint(prev: MarginPaint): MarginPaint;
}

export function createMarginPainter(readGeometry: () => MarginGeometry, readCells: () => MarginCell[]): MarginPainter {
  let geometry: MarginGeometry | null = null;
  return {
    moved() {
      geometry = null;
    },
    paint(prev) {
      if (!geometry) geometry = readGeometry();
      const next: MarginPaint = { cells: readCells(), top: geometry.top, height: geometry.height };
      return samePaint(prev, next) ? prev : next;
    },
  };
}
