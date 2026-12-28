// Read a card again and again while the page shows (SYS-platform-beta/editor-builders-page-live-refresh). A page that
// only scheduled its next read while visible stopped for good once its tab went to the back: a builder's sign-in, asked
// for in another tab, never showed until a reload. Here the reads pause while the tab is hidden and run again as soon as
// it shows, and only one chain of reads ever runs, however often a button asks for a read now.

/** The part of `document` this needs (a fake one in tests). */
export interface PollDoc {
  hidden: boolean;
  addEventListener(type: "visibilitychange", fn: () => void): void;
  removeEventListener(type: "visibilitychange", fn: () => void): void;
}
export interface PollTimers { set(fn: () => void, ms: number): unknown; clear(handle: unknown): void }
export interface Poll {
  /** Read now (after an action); the next read is timed from this one. */
  now(): Promise<void>;
  /** Stop reading (the page closed). */
  stop(): void;
}

const realTimers: PollTimers = {
  set: (fn, ms) => setTimeout(fn, ms),
  clear: (h) => clearTimeout(h as ReturnType<typeof setTimeout>),
};

/**
 * Runs `step` at once, then again after the delay (ms) it returns, only while the page shows. `step` keeps its own
 * errors and still returns a delay. When the tab comes back, it reads at once unless a read is already waiting.
 */
export function pollWhileShown(step: () => Promise<number>, doc: PollDoc = document, timers: PollTimers = realTimers): Poll {
  let timer: unknown;
  let inFlight = 0;
  let stopped = false;
  const run = async (): Promise<void> => {
    if (stopped) return;
    timers.clear(timer);
    timer = undefined;
    inFlight++;
    let delay: number;
    try { delay = await step(); } finally { inFlight--; }
    if (stopped) return;
    // a later read replaces an earlier one's timer, so two reads at once still leave one chain
    timers.clear(timer);
    timer = doc.hidden ? undefined : timers.set(() => void run(), delay);
  };
  const shown = (): void => { if (!stopped && !doc.hidden && timer === undefined && !inFlight) void run(); };
  doc.addEventListener("visibilitychange", shown);
  void run();
  return {
    now: run,
    stop: () => { stopped = true; timers.clear(timer); timer = undefined; doc.removeEventListener("visibilitychange", shown); },
  };
}
