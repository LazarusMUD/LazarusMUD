/**
 * SYS-platform-beta/client-terminal-rewrap-on-widen. The terminal's word wrap (`wrapNarrative`) writes real line ends at the
 * width the window had when a message arrived, so xterm cannot reflow it when the window widens: older lines stayed
 * wrapped narrow. This keeps every write as a function of the width; a width change clears the screen and writes them all
 * again at the new width. Display only: the same bytes in the same order.
 */
export type Render = (cols: number) => string;

/** Matches the terminal's scrollback (5000 lines): older writes are off the screen and the scrollback anyway. */
// cap: budget 5000 lines, the terminal's scrollback; older writes are gone from the screen too
export const WRITE_LOG_MAX = 5000;

/** Clear the screen and the scrollback, home the cursor, reset attributes (RIS + erase saved lines). */
export const CLEAR_ALL = "\x1bc\x1b[3J";

export class WriteLog {
  private items: Render[] = [];
  private cols = 0;

  constructor(private readonly max = WRITE_LOG_MAX) {}

  /** Records a write and returns its text at `cols`. */
  add(render: Render, cols: number): string {
    this.cols = cols;
    this.items.push(render);
    if (this.items.length > this.max) this.items.splice(0, this.items.length - this.max);
    return render(cols);
  }

  /** The whole log again at `cols`, whatever is on screen (a new paint under it: the book opened or closed). */
  redraw(cols: number): string {
    this.cols = cols;
    return CLEAR_ALL + this.items.map((r) => r(cols)).join("");
  }

  /** Every logged write at `cols`, with no screen clear: what Save Game Text keeps (mudplay-save-text-to-file). */
  text(cols: number): string {
    return this.items.map((r) => r(cols)).join("");
  }

  /** The text to write after a width change, or null when the width is the one already on screen (or nothing is logged). */
  replay(cols: number): string | null {
    if (cols === this.cols) return null;
    this.cols = cols;
    if (this.items.length === 0) return null;
    return CLEAR_ALL + this.items.map((r) => r(cols)).join("");
  }
}
