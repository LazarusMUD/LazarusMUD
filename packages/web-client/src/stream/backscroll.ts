/**
 * SYS-platform-beta/client-backscroll-indicator: whether the terminal is scrolled back from its latest line. The terminal
 * has no visible scrollbar (owner s679), so the jump-to-bottom chevron is the only cue; this module says when it shows.
 */

/** The part of xterm's buffer the watch reads. */
export interface ScrollBuffer {
  /** The top line of the viewport. */
  readonly viewportY: number;
  /** The top line of the viewport when it is scrolled to the bottom. */
  readonly baseY: number;
}

/** The part of xterm the watch uses (an `@xterm/xterm` Terminal satisfies it). */
export interface ScrollTerm {
  readonly buffer: { readonly active: ScrollBuffer };
  onScroll(listener: (y: number) => void): { dispose(): void };
  onWriteParsed(listener: () => void): { dispose(): void };
  scrollToBottom(): void;
}

/** True when the viewport shows older lines than the latest. */
export function isScrolledBack(buffer: ScrollBuffer): boolean {
  return buffer.viewportY < buffer.baseY;
}

/**
 * SYS-platform-beta/client-gecko-terminal-follow (owner, Floorp, s773: two characters in one window; the first one's terminal stopped
 * following within ~10 s while selected; no repro in Chromium or WebKit with the same two-character flow, e2e/live/twoCharFollow).
 * Whatever moves the view up without the player (a browser's scroll-position snap read back by xterm as a scroll of N rows), a view
 * that was at the latest line goes back to it unless the player scrolled in the last `INTENT_MS` (or still has a finger or the
 * pointer down on the terminal). A scroll the player made is never undone.
 */
export interface FollowGuard {
  /** True while a scroll may be the player's own. */
  intended(): boolean;
  /** Called on each stray scroll it undid (a count for the live probe). */
  onStray?: () => void;
}

/** How long after the player's last wheel, touch, key or pointer press on the terminal a scroll counts as theirs. */
// cap: engineering scroll intent window
export const INTENT_MS = 1000;

export interface ScrollIntent extends FollowGuard {
  /** A scroll the client makes for the player (Find's jump to a match). */
  mark(): void;
  dispose(): void;
}

/** The player's scroll input on `el` (the terminal's element), read by `watchBackscroll`'s guard. */
type Listens = Pick<EventTarget, "addEventListener" | "removeEventListener">;
/** `release`: where a press ends (the window: a pointer let go off the terminal still ends its hold). */
export function scrollIntent(el: Listens, release: Listens, now: () => number = () => performance.now(), onStray?: () => void): ScrollIntent {
  let last = -Infinity;
  let held = 0;
  const mark = () => { last = now(); };
  const down = () => { held = 1; mark(); };
  const up = () => { if (held > 0) { held = 0; mark(); } };
  const on: [Listens, string, EventListener][] = [
    [el, "wheel", mark], [el, "keydown", mark], [el, "touchmove", mark], [el, "pointerdown", down],
    [release, "pointerup", up], [release, "pointercancel", up],
  ];
  for (const [target, type, fn] of on) target.addEventListener(type, fn, { capture: true, passive: true });
  return {
    intended: () => held > 0 || now() - last < INTENT_MS,
    onStray,
    mark,
    dispose() { for (const [target, type, fn] of on) target.removeEventListener(type, fn, { capture: true }); },
  };
}

export interface BackscrollWatch {
  /** Scrolls to the latest line (the chevron's click). */
  jump(): void;
  /** Re-reads the buffer: for a viewport scroll seen only on the DOM. */
  refresh(): void;
  dispose(): void;
}

/**
 * Calls `onChange` each time the terminal goes from at-bottom to scrolled-back or back again (and once at the start if it
 * is already scrolled back). New output while scrolled back changes nothing: the viewport stays where the player left it.
 */
export function watchBackscroll(term: ScrollTerm, onChange: (scrolledBack: boolean) => void, guard?: FollowGuard): BackscrollWatch {
  let back = false;
  const refresh = () => {
    const now = isScrolledBack(term.buffer.active);
    if (now === back) return;
    // client-gecko-terminal-follow: a view at the latest line leaves it only on the player's own scroll.
    if (now && guard && !guard.intended()) {
      guard.onStray?.();
      term.scrollToBottom();
      return;
    }
    back = now;
    onChange(now);
  };
  const subs = [term.onScroll(refresh), term.onWriteParsed(refresh)];
  refresh();
  return {
    jump() {
      term.scrollToBottom();
      refresh();
    },
    refresh,
    dispose() {
      for (const sub of subs) sub.dispose();
    },
  };
}

/** The chevron's box inside `.term` (layout.css `.term-latest`): left and bottom insets and its size, in px. */
export const LATEST_INSET = 12;
export const LATEST_SIZE = 44;

/** A screen rectangle (a DOMRect satisfies it). */
export interface Box {
  readonly left: number;
  readonly right: number;
  readonly top: number;
  readonly bottom: number;
}

/**
 * How far the chevron rises above its resting spot so a sheet over the terminal's bottom-left (the phone's Chat drawer) never
 * covers it (owner s679, "Sit above Chat"): the covered height of the terminal, from the sheet's measured top, so it follows
 * the sheet as it resizes. 0 when there is no sheet or it is not over the chevron's column (landscape: the drawer sits right).
 * Clamped so the chevron stays inside the terminal.
 */
export function latestLift(term: Box, sheet: Box | null): number {
  if (!sheet) return 0;
  const colLeft = term.left + LATEST_INSET;
  const colRight = colLeft + LATEST_SIZE;
  if (sheet.right <= colLeft || sheet.left >= colRight || sheet.top >= term.bottom) return 0;
  const room = Math.max(0, term.bottom - term.top - LATEST_SIZE - 2 * LATEST_INSET);
  return Math.min(Math.ceil(term.bottom - sheet.top), room);
}

/** What the follow keepers need: the watch's terminal plus a write with a parsed callback. */
export interface RewriteTerm extends ScrollTerm {
  write(data: string, callback?: () => void): void;
}

type Frame = (cb: () => void) => unknown;

/** Back to the latest line now and again two frames later, after any scroll event the change left queued. */
function settle(term: ScrollTerm, frame: Frame): void {
  term.scrollToBottom();
  frame(() => frame(() => term.scrollToBottom()));
}

/**
 * SYS-platform-beta/client-terminal-follow-after-refit (U s768): a refit (the terminal's box changes width or height; the font
 * shrinks to keep 80 columns, so the row height changes) leaves a scroll event on the viewport that xterm reads against the
 * new row height as the player scrolling up: the view stopped following and new lines arrived below it (live: the Vellum book,
 * 2 runs of 5; fixture: 6-9 of 20 width changes, Lazarus with or without the book). A view at the latest line before `change`
 * goes back to it after; a view the player had scrolled back is left alone.
 */
export function keepFollowing(term: ScrollTerm, change: () => void, frame: Frame = requestAnimationFrame): void {
  const following = !isScrolledBack(term.buffer.active);
  change();
  if (following) settle(term, frame);
}

/**
 * The same for a width change that rewrites the whole log (`writeLog.replay`: a reset, the scrollback cleared, every line
 * again): the cleared scrollback clamps the viewport's scroll to the top, and that clamp's event is read as a scroll up.
 * `done` runs when the rewrite is parsed; the view goes back to the latest line then.
 */
export function followThroughRewrite(term: RewriteTerm, data: string, done: () => void, frame: Frame = requestAnimationFrame): void {
  const following = !isScrolledBack(term.buffer.active);
  term.write(data, () => {
    done();
    if (following) settle(term, frame);
  });
}
