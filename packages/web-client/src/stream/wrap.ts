/**
 * The terminal's word wrap (client-ui-spec §7.4.1 item 2). Display only: the engine's bytes are unchanged.
 *
 * The engine sends logical lines and leaves the wrap to the host, as vanilla does: the DLL PRFs long lines
 * (look-at-player's four sentences, `look <item>`, `action list`) and Galacticomm's `btutsw` width (MBBSEmu
 * `LineBreaker.cs`) breaks them at the last blank before column 80 (SYS-room-display/host-word-wrap; the engine's
 * oracle tests use the same rule, `engine/src/harness/hostWrap.ts`). `wrapNarrative` applies that rule at the
 * terminal's width. Under 80 columns (a phone held upright) it also rejoins the data's pre-wrapped prose (room and
 * monster descriptions break near column 75), so a paragraph re-wraps as a paragraph.
 *
 * Never re-wrapped: a line with cursor movement (any escape other than colour, a backspace or a carriage return),
 * and, under 80 columns, a table (a run of three or more blanks inside the line). A table too wide for the terminal is
 * squeezed instead, and drawn in smaller type where squeezing is not enough (stream/tableSqueeze.ts, owner pick s812).
 */
import { colourState, smallTypeRow, squeezeTable, tableBlocks } from "./tableSqueeze.js";

const SGR = /\x1b\[[0-9;]*m/y;
const CURSOR = /\x1b(?!\[[0-9;]*m)|[\b\r]/;
const TABLE = /\S {3,}\S/;
/** A pre-wrapped prose line in the data is at least this wide; a shorter line ends its paragraph. */
// cap: internal a pre-wrapped prose line is at least 60 columns wide
const PROSE_MIN = 60;

export const HOST_COLS = 80;

/** Splits a line into visible characters, each carrying the colour escapes that precede it. */
function cells(line: string): { esc: string; ch: string }[] {
  const out: { esc: string; ch: string }[] = [];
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

function visible(line: string): string {
  return line.replace(/\x1b\[[0-9;]*m/g, "");
}

/**
 * The host's break, colour-aware: a line that passes `width` columns breaks at its last blank, which the line end
 * replaces (a blank AT the overflow is replaced itself); a word longer than the width breaks at the width.
 * Colour escapes take no columns and stay with the character they precede.
 */
export function hostWrap(line: string, width = HOST_COLS): string[] {
  const out: string[] = [];
  let buf: { esc: string; ch: string }[] = [];
  let len = 0;
  const join = (cs: { esc: string; ch: string }[]) => cs.map((c) => c.esc + c.ch).join("");
  // An escape on a dropped blank still applies to what follows.
  const carry = (c: { esc: string; ch: string } | undefined, next: { esc: string; ch: string }[]) => {
    if (c?.esc && next.length) next[0] = { esc: c.esc + next[0].esc, ch: next[0].ch };
    else if (c?.esc) next.push({ esc: c.esc, ch: "" });
    return next;
  };
  for (const c of cells(line)) {
    buf.push(c);
    if (c.ch === "") continue;
    len++;
    if (len <= width) continue;
    if (/\s/.test(c.ch)) {
      out.push(join(buf.slice(0, -1)));
      buf = carry(c, []);
      len = 0;
      continue;
    }
    let li = buf.length - 1;
    while (li >= 0 && !/\s/.test(buf[li].ch)) li--;
    if (li < 0) {
      out.push(join(buf.slice(0, -1)));
      buf = [c];
    } else {
      out.push(join(buf.slice(0, li)));
      buf = carry(buf[li], buf.slice(li + 1));
    }
    len = buf.filter((b) => b.ch !== "").length;
  }
  out.push(join(buf));
  return out;
}

/** Can this line be word-wrapped at all? Not if it moves the cursor; under 80 columns, not if it is a table. */
function wrappable(line: string, width: number): boolean {
  if (CURSOR.test(line)) return false;
  return width >= HOST_COLS || !TABLE.test(visible(line));
}

/**
 * Rejoins pre-wrapped prose: a wide prose line followed by a line that starts with a visible, non-blank
 * character in the same colour (no escape first) continues one paragraph.
 */
function rejoin(lines: string[]): string[] {
  const out: string[] = [];
  for (const line of lines) {
    const prev = out[out.length - 1];
    if (
      prev !== undefined &&
      visible(prev).trimEnd().length >= PROSE_MIN &&
      /^[^\s\x1b]/.test(line) &&
      wrappable(prev, 0) &&
      wrappable(line, 0)
    ) {
      out[out.length - 1] = prev.trimEnd() + " " + line;
    } else {
      out.push(line);
    }
  }
  return out;
}

/**
 * Smaller type for a table that squeezing cannot fit: allowed while the type stays at least `minScale` of the terminal's
 * own size (Terminal.tsx: MIN_TABLE_FONT over its font size). Without it, or below it, such a table's lines wrap as before.
 */
export type TableFit = { minScale: number };

/** A narrative message's text (lines joined by "\n") as the terminal shows it at `width` columns. */
export function wrapNarrative(text: string, width: number, fit?: TableFit): string {
  let lines = text.split("\n");
  const plain = (l: string) => (wrappable(l, width) ? hostWrap(l, width) : [l]);
  if (width >= HOST_COLS) return lines.flatMap(plain).join("\n");
  lines = rejoin(lines);
  const out: string[] = [];
  let at = 0;
  for (const [first, last] of tableBlocks(lines)) {
    out.push(...lines.slice(at, first).flatMap(plain));
    at = last + 1;
    const block = lines.slice(first, last + 1);
    if (block.some((l) => CURSOR.test(l))) {
      out.push(...block.flatMap(plain));
      continue;
    }
    const sq = squeezeTable(block, width);
    if (sq.width <= width) out.push(...sq.lines);
    else if (fit && width / sq.width >= fit.minScale) {
      const before = lines.slice(0, first).join("\n");
      sq.lines.forEach((l, k) => {
        out.push(l === "" ? l : smallTypeRow(l, sq.width, width, colourState(before + sq.lines.slice(0, k).join("\n"))));
      });
    } else out.push(...sq.lines.flatMap(plain));
  }
  out.push(...lines.slice(at).flatMap(plain));
  return out.join("\n");
}
