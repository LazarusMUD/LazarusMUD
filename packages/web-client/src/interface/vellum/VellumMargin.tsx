import { useEffect, useRef, useState } from "react";
import type { Terminal as XTerm, IBufferLine, IBufferCell } from "@xterm/xterm";
import { Icon, type IconName } from "../../components/Icon.js";
import { marginCells, type MarginMark, type MarginRow } from "./margin.js";
import { createMarginPainter, EMPTY_PAINT, type MarginPaint } from "./marginPaint.js";

/**
 * SYS-platform-beta/vellum-shell: the margin column beside the terminal (renderer note, docs/streams/U.md "Vellum terminal
 * renderer"): a DOM sibling, one cell per visible row, repainted on xterm's render and scroll (one frame at most), never on the
 * panel paths. A frame reads only the buffer; the boxes are measured only after one moved, and an unchanged paint skips React's
 * render (vellum-margin-per-frame, marginPaint.ts). The marks are the shared icons until the art row (`vellum-art-plates`) draws the scribe's marks.
 */
const ICON: Record<MarginMark, IconName> = { place: "signpost", voice: "message", combat: "sword" };

/** Room-title ink: the game prints a room's name bold cyan (`ESC[1;36m`), which xterm keeps as palette 6 + bold (or 14). */
function titleInk(line: IBufferLine, cell: IBufferCell, cols: number): boolean {
  let any = false;
  for (let x = 0; x < cols; x++) {
    const c = line.getCell(x, cell);
    if (!c) break;
    const ch = c.getChars();
    if (!ch || ch === " ") continue;
    if (!c.isFgPalette()) return false;
    const fg = c.getFgColor();
    if (!(fg === 14 || (fg === 6 && c.isBold()))) return false;
    any = true;
  }
  return any;
}

function readRows(term: XTerm): MarginRow[] {
  const buf = term.buffer.active;
  const cell = buf.getNullCell();
  const rows: MarginRow[] = [];
  for (let y = buf.viewportY; y <= buf.viewportY + term.rows; y++) {
    const line = buf.getLine(y);
    if (!line) break;
    const text = line.translateToString(true);
    rows.push({ text, titleInk: text.trim() ? titleInk(line, cell, term.cols) : false });
  }
  return rows;
}

export function VellumMargin({ term, figures }: { term: XTerm; figures: boolean }) {
  const [host, setHost] = useState<HTMLDivElement | null>(null);
  const [painted, setPainted] = useState<MarginPaint>(EMPTY_PAINT);
  const shown = useRef<MarginPaint>(EMPTY_PAINT);

  useEffect(() => {
    if (!host) return;
    let frame = 0;
    const painter = createMarginPainter(
      () => {
        const screen = term.element?.querySelector(".xterm-screen");
        const box = host.getBoundingClientRect();
        const at = screen?.getBoundingClientRect();
        return { top: at ? at.top - box.top : 0, height: at && term.rows > 0 ? at.height / term.rows : 0 };
      },
      () => marginCells(readRows(term), figures).slice(0, term.rows),
    );
    const paint = () => {
      frame = 0;
      const next = painter.paint(shown.current);
      if (next === shown.current) return;
      shown.current = next;
      setPainted(next);
    };
    const soon = () => {
      if (!frame) frame = requestAnimationFrame(paint);
    };
    const moved = () => {
      painter.moved();
      soon();
    };
    soon();
    const subs = [term.onRender(soon), term.onScroll(soon), term.onResize(moved)];
    // A refit can move the rows with no render of xterm's own after it settles (Marks and Damage widens this column, the
    // terminal narrows, its font shrinks a frame later): a box that changes size measures and paints again, so the marks keep
    // to their rows.
    const boxes = new ResizeObserver(moved);
    boxes.observe(host);
    const screen = term.element?.querySelector(".xterm-screen");
    if (screen) boxes.observe(screen);
    if (term.element) boxes.observe(term.element);
    return () => {
      if (frame) cancelAnimationFrame(frame);
      subs.forEach((s) => s.dispose());
      boxes.disconnect();
    };
  }, [host, term, figures]);

  const { cells, top, height } = painted;
  return (
    <div ref={setHost} className="vl-margin" aria-hidden="true" data-figures={figures ? "1" : undefined}>
      {height > 0 && cells.map((c, i) => (c.mark || c.figure) && (
        <div key={i} className={`vl-mg${c.figure ? ` ${c.figure.kind}` : ""}`} style={{ top: top + i * height, height }}>
          {c.mark && <span className={`vl-mark ${c.mark}`}><Icon name={ICON[c.mark]} size={Math.min(18, Math.round(height))} /></span>}
          {c.figure && <span className="vl-fig">{c.figure.text}</span>}
        </div>
      ))}
    </div>
  );
}
