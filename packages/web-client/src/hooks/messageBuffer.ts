// SYS-platform-beta/ws-replay-buffer-bounded (s830): the game socket's replay buffer (useGameConnection `messageBufferRef`)
// kept every frame for the socket's whole life: a measured 26-minute fight held ~5000 MessageEvents (1.2-1.4 MB) and a
// day-long session would hold all of its frames, each replayed into the terminal on every remount. Two readers use it:
// the stream tap and the terminal replay the frames that came before they attached (the head), and the terminal also
// replays its scrollback when it remounts on a layout change (the tail). The middle is never read usefully: it is dropped.

/** Frames kept from the socket's start: the sign-in and entering frames, before either reader attaches. */
// cap: engineering the readers attach within a second of the socket's first frames (a sign-in sends well under 100)
export const BUFFER_HEAD = 500;
/** Frames kept at the end: more than the terminal's 5000-line scrollback (Terminal.tsx), at about one line a frame. */
// cap: derived Terminal.tsx scrollback 5000 lines, about one line a frame in a measured fight (5096 frames, 4383 lines)
export const BUFFER_TAIL = 10_000;
/** The middle is cut this many frames at a time, so a push is not a 10k-element shift every frame. */
// cap: engineering amortises the cut
export const BUFFER_CUT = 1_000;

/** Adds a frame, cutting the oldest middle frames once the buffer is BUFFER_CUT past its head + tail. */
export function keepFrame<T>(buf: T[], frame: T): void {
  buf.push(frame);
  if (buf.length >= BUFFER_HEAD + BUFFER_TAIL + BUFFER_CUT) buf.splice(BUFFER_HEAD, BUFFER_CUT);
}
