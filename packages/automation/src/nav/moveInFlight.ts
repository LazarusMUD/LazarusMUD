/**
 * A move one run leaves on its way to the next (SYS-platform-beta/travel-escape-move-in-flight, path-start-trip-move-in-flight):
 * a trip, a recorded path or Step Back that takes over types nothing planned from the room being left.
 */
import { ANSWER_TIMEOUT_MS } from "./travel/limits.js";
import { BACK_WAIT_MS } from "./trail.js";

/** A move typed from room `from` at `at` and not answered yet; `line` = its number, none when it can land after its line is done. */
export interface MoveInFlight {
  from: string | null;
  at: number;
  line?: number;
}

/**
 * Whether that move is still to be waited for: the player is in the room it left and its line is not done. One that can land
 * after its line is done (a drop) has no line: BACK_WAIT_MS, as for Step Back.
 */
export function stillInFlight(m: MoveInFlight, room: string | null, linesDone: number, now: number): boolean {
  const age = now - m.at;
  return room === m.from && (m.line === undefined ? age < BACK_WAIT_MS : linesDone < m.line && age < ANSWER_TIMEOUT_MS);
}

/** The later of the last trip's move and the last path's: both may have stopped with one unanswered. */
export function latestMove(a: MoveInFlight | null, b: MoveInFlight | null): MoveInFlight | null {
  return a && b ? (a.at >= b.at ? a : b) : a ?? b;
}
