/**
 * SYS-platform-beta/vellum-gap-phone-move-pad (owner s810: "tappable exits in the terminal"): the room's exits line, as the
 * game printed it, takes a tap on each way; a tap sends that direction, the line a player would type. Only the latest exits
 * line that matches the room the client knows (`exits` in the game state) takes taps: an older room's line, or the one
 * `look <dir>` prints for the next room, never sends a move from here. The text is never changed; the client only lays a
 * tap target over each way (an xterm decoration), so selection and scroll-back work as before.
 */
import type { IDecoration, IMarker, Terminal as XTerm } from "@xterm/xterm";
import { exitsLine } from "@lazarus/automation/model/stream/matchers";
import { exitDirection } from "../actions/filter.js";

/** One row of the terminal buffer as the finder reads it: its text, soft wrap and the colours at its ends. */
export interface ExitRow {
  text: string;
  /** xterm continued the row above here (a soft wrap). */
  wrapped: boolean;
  /** The colour of the first and last visible cells, as one key each. */
  lead: string;
  tail: string;
}

/** A tap target: one way on the exits line, in buffer cells (row relative to the rows given). */
export interface ExitSpan {
  row: number;
  x: number;
  width: number;
  /** What the tap sends: the direction's command, as typed. */
  command: string;
  /** The span is on the line's first or last row: its target may reach above or below it (no other way is there). */
  edge: { top: boolean; bottom: boolean };
}

/** How many rows up from the bottom the finder looks. */
// cap: internal the latest exits line is looked for in the last 400 rows; combat that pushes it further keeps the exit buttons
export const EXIT_SCAN_ROWS = 400;
/** The most rows one exits line takes on the narrowest screen (ten ways at 30 columns). */
// cap: internal an exits line spans at most 4 rows; a longer run is not an exits line
const EXIT_LINE_ROWS = 4;

/** The rows one exits line takes, from `start` (a row the label begins): its soft and hard continuations. */
function blockEnd(rows: readonly ExitRow[], start: number, isLabel: (text: string) => boolean): number {
  let end = start;
  while (end + 1 < rows.length && end - start + 1 < EXIT_LINE_ROWS) {
    const next = rows[end + 1];
    const here = rows[end];
    const soft = next.wrapped;
    const hard = !next.wrapped && next.text.trim() !== "" && /^\S/.test(next.text) && next.lead === here.tail && !isLabel(next.text);
    if (!soft && !hard) break;
    end++;
  }
  return end;
}

const sameList = (a: readonly string[], b: readonly string[]) =>
  a.length === b.length && a.every((x, i) => x.trim().toLowerCase() === b[i].trim().toLowerCase());

/**
 * The tap targets of the latest exits line whose ways are `current` (the room the client knows), or none.
 * `isLabel` says whether a row starts the game's exits line; `command` gives a way's direction command, or null.
 */
export function latestExitSpans(
  rows: readonly ExitRow[],
  current: readonly string[],
  isLabel: (text: string) => boolean = exitsLine,
  command: (exit: string) => string | null = (e) => exitDirection(e)?.command ?? null,
): ExitSpan[] {
  if (current.length === 0) return [];
  for (let start = rows.length - 1; start >= 0; start--) {
    const row = rows[start];
    if (row.wrapped || !isLabel(row.text)) continue;
    // The longest run of continuation rows first, then shorter ones: a row after the line in the same colour is not a way.
    for (let end = blockEnd(rows, start, isLabel); end >= start; end--) {
      const spans = spansOf(rows, start, end, current, command);
      if (spans) return spans;
    }
  }
  return [];
}

/** The tap targets of rows `start`..`end` read as one exits line, or null when its ways are not `current`. */
function spansOf(rows: readonly ExitRow[], start: number, end: number, current: readonly string[], command: (exit: string) => string | null): ExitSpan[] | null {
  // The line as one string, with each character's cell; a hard break stood for one blank (stream/wrap.ts hostWrap).
  let text = "";
  const at: { row: number; x: number }[] = [];
  for (let r = start; r <= end; r++) {
    const t = rows[r].text.replace(/\s+$/, "");
    if (r > start && !rows[r].wrapped) { text += " "; at.push({ row: r, x: -1 }); }
    for (let x = 0; x < t.length; x++) { text += t[x]; at.push({ row: r, x }); }
  }
  const colon = text.indexOf(":");
  if (colon < 0) return null;
  const ways: { text: string; from: number }[] = [];
  let from = colon + 1;
  for (const part of text.slice(colon + 1).split(",")) {
    const lead = part.length - part.trimStart().length;
    ways.push({ text: part.trim(), from: from + lead });
    from += part.length + 1;
  }
  // A trailing period, if a world's line has one, is not part of the last way.
  const last = ways[ways.length - 1];
  if (last) last.text = last.text.replace(/\.$/, "");
  if (!sameList(ways.map((w) => w.text), current)) return null;
  const spans: ExitSpan[] = [];
  for (const w of ways) {
    const cmd = command(w.text);
    if (!cmd || w.text === "") continue;
    // One span per row the way covers (a way can break across a soft wrap).
    let i = w.from;
    const stop = w.from + w.text.length;
    while (i < stop) {
      const first = at[i];
      let j = i;
      while (j + 1 < stop && at[j + 1].row === first.row && at[j + 1].x === at[j].x + 1) j++;
      if (first.x >= 0) spans.push({ row: first.row, x: first.x, width: at[j].x - first.x + 1, command: cmd, edge: { top: first.row === start, bottom: first.row === end } });
      i = j + 1;
    }
  }
  return spans;
}

type Cell = { getFgColor(): number; getFgColorMode(): number; isBold(): number; getChars(): string };
type Line = { isWrapped: boolean; length: number; translateToString(trim?: boolean): string; getCell(x: number): Cell | undefined };

const colourKey = (cell: Cell | undefined): string => (cell ? `${cell.getFgColorMode()}:${cell.getFgColor()}:${cell.isBold()}` : "");

/** A buffer line as the finder reads it. */
export function exitRow(line: Line): ExitRow {
  const text = line.translateToString(true);
  let lastX = -1;
  for (let x = text.length - 1; x >= 0; x--) if (text[x] !== " ") { lastX = x; break; }
  let firstX = text.search(/\S/);
  if (firstX < 0) firstX = 0;
  return { text, wrapped: line.isWrapped, lead: colourKey(line.getCell(firstX)), tail: colourKey(lastX >= 0 ? line.getCell(lastX) : undefined) };
}

/** A tap is a press that lifts close to where it went down, soon: a drag or a held press scrolls or selects instead. */
// cap: internal a tap moves at most 10 px and lasts at most 600 ms, the usual tap slop; more is a scroll or a long press
const TAP_SLOP = 10;
// cap: internal see TAP_SLOP
const TAP_MS = 600;

export interface ExitTaps {
  /** Look for the latest exits line again (after a write, or when the room changes). */
  refresh(): void;
  dispose(): void;
}

/**
 * Lays a tap target over each way of the latest exits line in `term`. `current` reads the room's exits at refresh time;
 * `send` gets the direction command on a tap. The targets are decorations, so they follow the line through scroll-back.
 */
export function watchExitTaps(term: XTerm, current: () => readonly string[], send: (command: string) => void): ExitTaps {
  let shown: { key: string; marks: { marker: IMarker; decoration: IDecoration | undefined }[] } = { key: "", marks: [] };
  const clear = () => {
    for (const m of shown.marks) { m.decoration?.dispose(); m.marker.dispose(); }
    shown = { key: "", marks: [] };
  };
  const refresh = () => {
    const buf = term.buffer.active;
    if (buf.type !== "normal") return clear();
    const first = Math.max(0, buf.length - EXIT_SCAN_ROWS);
    const rows: ExitRow[] = [];
    for (let y = first; y < buf.length; y++) {
      const line = buf.getLine(y);
      rows.push(line ? exitRow(line as unknown as Line) : { text: "", wrapped: false, lead: "", tail: "" });
    }
    const spans = latestExitSpans(rows, current());
    const key = spans.map((s) => `${s.row + first}:${s.x}:${s.width}:${s.command}`).join("|");
    if (key === shown.key && shown.marks.every((m) => !m.marker.isDisposed)) return;
    clear();
    shown.key = key;
    const cursorLine = buf.baseY + buf.cursorY;
    for (const s of spans) {
      const marker = term.registerMarker(s.row + first - cursorLine);
      if (!marker) continue;
      const decoration = term.registerDecoration({ marker, x: s.x, width: s.width, layer: "top" });
      let wired = false;
      decoration?.onRender((el) => {
        if (wired) return;
        wired = true;
        el.classList.add("term-exit");
        if (s.edge.top) el.classList.add("top");
        if (s.edge.bottom) el.classList.add("bottom");
        el.setAttribute("role", "button");
        el.setAttribute("aria-label", s.command);
        let down: { x: number; y: number; t: number } | null = null;
        el.addEventListener("pointerdown", (e) => {
          if (e.pointerType === "mouse" && e.button !== 0) return;
          down = { x: e.clientX, y: e.clientY, t: e.timeStamp };
        });
        el.addEventListener("pointercancel", () => { down = null; });
        el.addEventListener("pointerup", (e) => {
          const d = down;
          down = null;
          if (!d || Math.hypot(e.clientX - d.x, e.clientY - d.y) > TAP_SLOP || e.timeStamp - d.t > TAP_MS) return;
          if (term.hasSelection()) return; // a press that ended a selection is not a tap
          send(s.command);
        });
      });
      shown.marks.push({ marker, decoration });
    }
  };
  return { refresh, dispose: clear };
}
