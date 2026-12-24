/**
 * SYS-platform-beta/phone-table-lines-scroll-sideways, owner pick s812 (idea 1, "Squeeze"): a table line wider than the
 * terminal (a phone held upright: 40 columns Original, 47 Lazarus) first gives up the spaces between its columns; where it
 * still does not fit, the whole table is drawn in smaller type (stream/tableType.ts), never folded and never scrolled
 * sideways. Display only: the game's words, order and colours are unchanged, and at 80 columns nothing here runs.
 *
 * A table is a run of lines in one message (the stat sheet, a shop list, the spell list, who, any other column list):
 * - its rows have two or more blanks inside them, or are rules (one character repeated), or start with a blank (an
 *   indented title);
 * - at least one row has three or more blanks inside it, or is a rule (so indented prose alone is never a table);
 * - blank lines inside the run belong to it; one heading line just above it (no closing punctuation, as the spell
 *   list's column names) belongs to it too.
 * A gap is a stretch of columns blank on every row of the table (titles and rules aside). Squeezing takes one column at a
 * time from the widest gap, on every line at once, so the columns stay lined up; a gap between columns keeps at least one
 * blank, a left margin can go to none.
 */

const SGR_ALL = /\x1b\[[0-9;]*m/g;
const SGR = /\x1b\[[0-9;]*m/y;

export type Cell = { esc: string; ch: string };

/** Splits a line into visible characters, each carrying the colour escapes that precede it (a trailing escape: ch ""). */
export function cells(line: string): Cell[] {
  const out: Cell[] = [];
  let esc = "";
  let i = 0;
  while (i < line.length) {
    SGR.lastIndex = i;
    const m = SGR.exec(line);
    if (m) {
      esc += m[0];
      i += m[0].length;
      continue;
    }
    out.push({ esc, ch: line[i] });
    esc = "";
    i++;
  }
  if (esc) out.push({ esc, ch: "" });
  return out;
}

export const visible = (line: string): string => line.replace(SGR_ALL, "");
const join = (cs: Cell[]): string => cs.map((c) => c.esc + c.ch).join("");

/** The line without its trailing blanks (their colour escapes kept, so the colour that follows is unchanged). */
export function trimEndCells(line: string): string {
  const cs = cells(line);
  let end = cs.length;
  let tail = "";
  while (end > 0 && (cs[end - 1].ch === " " || cs[end - 1].ch === "")) {
    tail = cs[end - 1].esc + tail;
    end--;
  }
  return join(cs.slice(0, end)) + tail;
}

// cap: internal a rule is at least 8 of one character (the who list's 19 '=', the shop list's 54 '-')
const RULE_MIN = 8;
export const isRule = (v: string): boolean => {
  const t = v.trim();
  return t.length >= RULE_MIN && new Set(t).size === 1 && !/\w/.test(t);
};
const WIDE_GAP = /\S {3,}\S/;
const GAP = /\S {2,}\S/;
const tableRow = (v: string): boolean => GAP.test(v) || isRule(v) || /^ +\S/.test(v);
const anchors = (v: string): boolean => WIDE_GAP.test(v) || isRule(v);
/** A column heading above a table: words with no closing punctuation (the spell list's column names). */
const heading = (v: string): boolean => /^\S/.test(v) && /\S \S/.test(v) && !/[.!?:,;)"'\]]\s*$/.test(v);
/** An indented title (the who list's heading): a blank first, one run of words. */
const title = (v: string): boolean => /^ +\S/.test(v) && !GAP.test(v.trim());

/** The tables in `lines`, as [first, last] line indexes (inclusive). */
export function tableBlocks(lines: string[]): [number, number][] {
  const vis = lines.map((l) => visible(l).trimEnd());
  const out: [number, number][] = [];
  let i = 0;
  while (i < vis.length) {
    if (!tableRow(vis[i])) {
      i++;
      continue;
    }
    let j = i;
    let hasAnchor = false;
    // A run of table rows, blank lines inside it allowed.
    for (let k = i; k < vis.length; k++) {
      if (vis[k] === "") continue;
      if (!tableRow(vis[k])) break;
      j = k;
      hasAnchor ||= anchors(vis[k]);
    }
    if (hasAnchor) {
      const first = i > 0 && vis[i - 1] !== "" && heading(vis[i - 1]) && vis[i - 1].length <= Math.max(...vis.slice(i, j + 1).map((v) => v.length)) ? i - 1 : i;
      out.push([first, j]);
    }
    i = j + 1;
  }
  return out;
}

export type Squeezed = {
  /** The table's lines, trailing blanks dropped, with the squeezed columns taken out. */
  lines: string[];
  /** The widest line after squeezing, in columns. */
  width: number;
};

/**
 * Squeezes a table's lines toward `cols` columns: one column at a time from the widest gap, on every line, until the
 * widest line fits or every gap is down to its least (one blank between columns, none for a left margin). Lines are
 * returned without trailing blanks either way.
 */
export function squeezeTable(block: string[], cols: number): Squeezed {
  const lines = block.map(trimEndCells);
  const vis = lines.map(visible);
  const width0 = Math.max(0, ...vis.map((v) => v.length));
  if (width0 <= cols) return { lines, width: width0 };
  const rows = vis.filter((v) => v !== "" && !isRule(v) && !title(v));
  const W = Math.max(0, ...rows.map((v) => v.length));
  const blank = Array.from({ length: W }, (_, x) => rows.every((v) => x >= v.length || v[x] === " "));
  // Gaps: [start, length, least kept].
  const gaps: [number, number, number][] = [];
  for (let x = 0; x < W; ) {
    if (!blank[x]) {
      x++;
      continue;
    }
    const s = x;
    while (x < W && blank[x]) x++;
    if (x < W) gaps.push([s, x - s, s === 0 ? 0 : 1]);
  }
  const lost = gaps.map(() => 0);
  let need = width0 - cols;
  while (need > 0) {
    let best = -1;
    for (let g = 0; g < gaps.length; g++) {
      const room = gaps[g][1] - lost[g] - gaps[g][2];
      if (room > 0 && (best < 0 || gaps[g][1] - lost[g] > gaps[best][1] - lost[best])) best = g;
    }
    if (best < 0) break;
    lost[best]++;
    need--;
  }
  const taken = new Set<number>();
  gaps.forEach(([s, n], g) => {
    for (let x = s + n - lost[g]; x < s + n; x++) taken.add(x);
  });
  if (taken.size === 0) return { lines, width: width0 };
  const out = lines.map((line) => {
    const kept: Cell[] = [];
    let carry = "";
    let x = 0;
    for (const c of cells(line)) {
      if (c.ch === "") {
        kept.push({ esc: carry + c.esc, ch: "" });
        carry = "";
        continue;
      }
      if (taken.has(x++) && c.ch === " ") {
        carry += c.esc; // a dropped blank's colour still applies to what follows
        continue;
      }
      kept.push({ esc: carry + c.esc, ch: c.ch });
      carry = "";
    }
    if (carry) kept.push({ esc: carry, ch: "" });
    return join(kept);
  });
  const outVis = out.map(visible);
  const ruleless = Math.max(0, ...outVis.filter((v) => !isRule(v)).map((v) => v.length));
  // A rule as wide as the table before squeezing is cut to the table's new width.
  const fitted = out.map((l, k) => (isRule(outVis[k]) && outVis[k].length > ruleless ? cutTo(l, ruleless) : l));
  return { lines: fitted, width: Math.max(0, ...fitted.map((l) => visible(l).length)) };
}

/** The line's first `n` visible characters, every colour escape kept. */
function cutTo(line: string, n: number): string {
  let x = 0;
  return cells(line).map((c) => c.esc + (c.ch !== "" && x++ < n ? c.ch : "")).join("");
}

/** The OSC the terminal reads to draw a table line in smaller type (Terminal.tsx registers its handler). */
export const TABLE_OSC = 7717;

/**
 * One table line in smaller type: an OSC carrying the table's width and the line itself (with the colour state it starts
 * in), then the line's first `cols` characters hidden (SGR 8), so the terminal keeps one row per table line and Find
 * still sees the words. Every colour escape of the line is still written, so the colour after the table is unchanged.
 */
export function smallTypeRow(line: string, width: number, cols: number, colourBefore: string): string {
  const payload = encodeURIComponent(colourBefore + line);
  let x = 0;
  const hidden = cells(line).map((c) => (c.esc ? c.esc + "\x1b[8m" : "") + (c.ch !== "" && x++ < cols ? c.ch : "")).join("");
  return `\x1b]${TABLE_OSC};${width};${payload}\x07\x1b[8m${hidden}\x1b[28m`;
}

/** Reads `smallTypeRow`'s OSC payload back: the table's width and the line (its colour state first). */
export function readSmallTypeRow(data: string): { width: number; line: string } | null {
  const semi = data.indexOf(";");
  const width = Number(data.slice(0, semi));
  if (semi < 0 || !Number.isFinite(width) || width <= 0) return null;
  try {
    return { width, line: decodeURIComponent(data.slice(semi + 1)) };
  } catch {
    return null;
  }
}

/** The colour escapes of `text`, from its last reset (`ESC[m`, `ESC[0m`, `ESC[0;32m`) on (the colour state at its end). */
export function colourState(text: string): string {
  const all = text.match(SGR_ALL) ?? [];
  let from = 0;
  all.forEach((e, k) => {
    if (/^\x1b\[0*[;m]/.test(e)) from = k;
  });
  return all.slice(from).join("");
}
