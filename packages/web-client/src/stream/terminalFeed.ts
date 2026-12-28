/**
 * SYS-platform-beta/replay-buffer-remount-stall. A terminal that mounts again (a layout change) replays the socket's buffer
 * (hooks/messageBuffer.ts, up to ~11,500 frames). It used to do that in one task, about half of it for lines past the
 * scrollback. Now it starts where the scrollback starts (`replayStart`) and writes in short slices (`TerminalFeed`).
 */

/** The terminal's scrollback, in lines. */
// cap: engineering the scrollback the terminal has always had (about 30 minutes of a steady fight)
export const SCROLLBACK = 5000;
/** Lines replayed: the scrollback, the screen under it, and room to spare (a screen is well under 200 rows). */
// cap: derived SCROLLBACK plus the tallest screen
export const REPLAY_LINES = SCROLLBACK + 200;
/** How long one slice writes before the page gets a turn. */
// cap: engineering half a 60 Hz frame, so input and drawing fit beside it
export const SLICE_MS = 8;

/**
 * The first frame worth replaying: the frames from here on fill `lines` lines at least. Counted without parsing, and only
 * from below (a narrative frame is one line or more, anything else none), so no line the scrollback would show is left out.
 */
export function replayStart(frames: readonly { data: unknown }[], lines = REPLAY_LINES): number {
  let n = 0;
  for (let i = frames.length - 1; i >= 0; i--) {
    const data = frames[i].data;
    if (typeof data !== "string" || !data.includes('"type":"narrative"') || data.includes('"partial":true')) continue;
    if (++n >= lines) return i;
  }
  return 0;
}

/** Runs `next` after the page had a turn. A message, not a timer: a hidden tab's timers run once a second. */
function afterTurn(next: () => void): void {
  const ch = new MessageChannel();
  ch.port1.onmessage = () => {
    ch.port1.close();
    next();
  };
  ch.port2.postMessage(0);
}

/**
 * The terminal's writes in order. Until `open` they wait; then the waiting ones run in slices of SLICE_MS, and a write that
 * arrives meanwhile goes behind them. With none waiting a write runs at once.
 */
export class TerminalFeed {
  private waiting: (() => void)[] = [];
  private at = 0;
  private opened = false;
  private gone = false;

  constructor(
    private readonly now: () => number = () => performance.now(),
    private readonly yieldTurn: (next: () => void) => void = afterTurn,
  ) {}

  run(job: () => void): void {
    if (this.gone) return;
    if (this.opened && this.waiting.length === 0) job();
    else this.waiting.push(job);
  }

  open(): void {
    if (this.opened) return;
    this.opened = true;
    this.slice();
  }

  dispose(): void {
    this.gone = true;
    this.waiting = [];
  }

  private slice(): void {
    const end = this.now() + SLICE_MS;
    while (this.at < this.waiting.length) {
      const job = this.waiting[this.at++];
      try {
        job();
      } catch (err) {
        console.error("terminal: a waiting write failed", err); // the ones behind it still run
      }
      if (this.gone) return;
      if (this.now() >= end && this.at < this.waiting.length) {
        this.yieldTurn(() => { if (!this.gone) this.slice(); });
        return;
      }
    }
    this.waiting = [];
    this.at = 0;
  }
}
