/**
 * The smaller type of a table squeezing could not fit (stream/tableSqueeze.ts, owner pick s812): the line is drawn over its
 * own terminal row, whose text is hidden, in the terminal's font at the size that fits the table's widest line.
 * The colours are the terminal theme's, as xterm would draw them (bold draws the bright colour, dim is half strength).
 */
import type { ITheme } from "@xterm/xterm";

export type Run = { text: string; fg: number | null; bold: boolean; dim: boolean };

/** The line as runs of one colour each: `fg` is an ANSI colour 0-15, null for the default. Backgrounds are not drawn. */
export function sgrRuns(line: string): Run[] {
  const runs: Run[] = [];
  let fg: number | null = null;
  let bold = false;
  let dim = false;
  const re = /\x1b\[([0-9;]*)m|([^\x1b]+)/g;
  for (let m = re.exec(line); m; m = re.exec(line)) {
    if (m[2] !== undefined) {
      const last = runs[runs.length - 1];
      if (last && last.fg === fg && last.bold === bold && last.dim === dim) last.text += m[2];
      else runs.push({ text: m[2], fg, bold, dim });
      continue;
    }
    const ps = m[1] === "" ? [0] : m[1].split(";").map((p) => (p === "" ? 0 : Number(p)));
    for (let i = 0; i < ps.length; i++) {
      const p = ps[i];
      if (p === 0) [fg, bold, dim] = [null, false, false];
      else if (p === 1) bold = true;
      else if (p === 2) dim = true;
      else if (p === 22) [bold, dim] = [false, false];
      else if (p >= 30 && p <= 37) fg = p - 30;
      else if (p === 39) fg = null;
      else if (p >= 90 && p <= 97) fg = p - 90 + 8;
      else if (p === 38) {
        if (ps[i + 1] === 5) {
          fg = ps[i + 2] < 16 ? ps[i + 2] : null;
          i += 2;
        } else if (ps[i + 1] === 2) {
          fg = null;
          i += 4;
        }
      } else if (p === 48) i += ps[i + 1] === 5 ? 2 : ps[i + 1] === 2 ? 4 : 0;
    }
  }
  return runs;
}

const ANSI: (keyof ITheme)[] = [
  "black", "red", "green", "yellow", "blue", "magenta", "cyan", "white",
  "brightBlack", "brightRed", "brightGreen", "brightYellow", "brightBlue", "brightMagenta", "brightCyan", "brightWhite",
];

/** A run's colour in `theme`: bold takes the bright colour of 0-7, as xterm's drawBoldTextInBrightColors does. */
export function runColour(run: Run, theme: ITheme): string | undefined {
  if (run.fg === null) return theme.foreground;
  const idx = run.bold && run.fg < 8 ? run.fg + 8 : run.fg;
  return theme[ANSI[idx]] as string | undefined;
}

/** The type size that fits `width` columns into `cols` at the terminal's `size`, a tenth of a pixel under. */
export function tableTypeSize(size: number, cols: number, width: number): number {
  return Math.floor((size * Math.min(1, cols / width)) * 10) / 10;
}

/** Fills a decoration's element with the line in smaller type. */
export function drawTableLine(el: HTMLElement, line: string, size: number, family: string, theme: ITheme): void {
  el.classList.add("table-type");
  const rowHeight = el.style.height;
  Object.assign(el.style, {
    fontFamily: family,
    fontSize: `${size}px`,
    lineHeight: rowHeight,
    whiteSpace: "pre",
    overflow: "visible",
    pointerEvents: "none",
  });
  el.replaceChildren(
    ...sgrRuns(line).map((run) => {
      const span = document.createElement("span");
      span.textContent = run.text;
      const colour = runColour(run, theme);
      if (colour) span.style.color = colour;
      if (run.bold) span.style.fontWeight = "bold";
      if (run.dim) span.style.opacity = "0.5";
      return span;
    }),
  );
}
