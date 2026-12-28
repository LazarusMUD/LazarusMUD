import { useRef, useState, type TouchEvent } from "react";

/** The shortest swipe that moves, in px; anything shorter is a tap (it focuses the command line). */
// cap: internal swipe threshold of 32 px; a shorter move is a tap
export const SWIPE_MIN = 32;

/** The phone command line's hint, so the swipe can be found. */
export const PHONE_COMMAND_HINT = "Command, or swipe here to move";
/** The same hint in the book on a phone, whose command line shares its row with Send (about 200 px held sideways on a 667 px phone; main s812). */
export const BOOK_COMMAND_HINT = "Type, or swipe to move";

/** Compass sectors counter-clockwise from east, 45° each. */
const SECTORS = ["e", "ne", "n", "nw", "w", "sw", "s", "se"] as const;

/**
 * The direction command a swipe on the phone's command line sends: one finger picks one of the
 * eight compass directions by angle (up the screen = north); two fingers swiping up or down send
 * `u` / `d`. Null = not a swipe (too short, or a sideways two-finger drag).
 */
export function swipeDirection(dx: number, dy: number, fingers: number): string | null {
  if (Math.hypot(dx, dy) < SWIPE_MIN) return null;
  if (fingers >= 2) {
    if (Math.abs(dy) <= Math.abs(dx)) return null;
    return dy < 0 ? "u" : "d";
  }
  const sector = Math.round(Math.atan2(-dy, dx) / (Math.PI / 4));
  return SECTORS[((sector % 8) + 8) % 8];
}

/**
 * Swipe-to-move on an element (client-ui-spec §7.4.1). A swipe sends its direction and cancels
 * the touch, so the command line is not focused and no keyboard opens; a tap passes through.
 * `flash` is the last direction sent, with a key that changes on every swipe (the row shows it briefly).
 */
export function useSwipeMove(send: (command: string) => void, enabled: boolean) {
  const start = useRef<{ x: number; y: number; fingers: number } | null>(null);
  const [flash, setFlash] = useState<{ dir: string; key: number } | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const handlers = enabled
    ? {
        onTouchStart(e: TouchEvent) {
          const t = e.touches[0];
          if (!start.current) start.current = { x: t.clientX, y: t.clientY, fingers: e.touches.length };
          else start.current.fingers = Math.max(start.current.fingers, e.touches.length);
        },
        onTouchMove(e: TouchEvent) {
          if (start.current) start.current.fingers = Math.max(start.current.fingers, e.touches.length);
        },
        onTouchEnd(e: TouchEvent) {
          const s = start.current;
          if (!s || e.touches.length > 0) return; // wait for the last finger
          start.current = null;
          const t = e.changedTouches[0];
          const dir = swipeDirection(t.clientX - s.x, t.clientY - s.y, s.fingers);
          if (!dir) return;
          e.preventDefault();
          send(dir);
          setFlash((f) => ({ dir, key: (f?.key ?? 0) + 1 }));
          if (timer.current) clearTimeout(timer.current);
          timer.current = setTimeout(() => setFlash(null), 700);
        },
        onTouchCancel() {
          start.current = null;
        },
      }
    : {};
  return { handlers, flash };
}
