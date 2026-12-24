/**
 * SYS-platform-beta/v15-held-scrollback (owner s699, ui-v15-talk.md Terminal picks): under Lazarus, scrolling the terminal
 * back holds the view (client-backscroll-indicator already keeps it put) and the chevron grows into a chip saying how many
 * lines arrived below since (owner pick B, s722). Pure parts: the count and the words. Original keeps the bare chevron.
 */

/** Above this the count reads "99+". */
// cap: internal display width, 99 then "99+", so the badge stays two digits wide
export const COUNT_CAP = 99;

/** The number as shown: "99+" past the cap. */
export const countText = (n: number): string => (n > COUNT_CAP ? `${COUNT_CAP}+` : String(n));

/** The chip's words: "1 new line", "12 new lines", "99+ new lines". */
export const newLinesLabel = (n: number): string => `${countText(n)} new ${n === 1 ? "line" : "lines"}`;

/** The part of xterm the counter reads (an `@xterm/xterm` Terminal satisfies it). */
export interface LineFeedTerm {
  onLineFeed(listener: () => void): { dispose(): void };
}

export interface NewLineCounter {
  /** The terminal went back (true) or reached the latest line (false): reaching it clears the count. */
  setBack(back: boolean): void;
  /** Stops counting from this point on (a rewrap replay rewrites old lines: they are not new). */
  pause(on: boolean): void;
  dispose(): void;
}

/**
 * Counts the lines that arrive while the terminal is scrolled back; calls `onCount` on each change. At the latest line the
 * count is 0 and stays 0 while output follows.
 */
export function countNewLines(term: LineFeedTerm, onCount: (n: number) => void): NewLineCounter {
  let back = false;
  let paused = false;
  let n = 0;
  const set = (next: number) => {
    if (next === n) return;
    n = next;
    onCount(n);
  };
  const sub = term.onLineFeed(() => {
    if (back && !paused) set(n + 1);
  });
  return {
    setBack(next) {
      back = next;
      if (!back) set(0);
    },
    pause(on) {
      paused = on;
    },
    dispose() {
      sub.dispose();
    },
  };
}
