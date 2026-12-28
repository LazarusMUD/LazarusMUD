/**
 * SYS-platform-beta/key-door-wait-false-stop (owner s834): a member who sneaks in prints nothing, so the room
 * list leaves them out until the room is shown again (engine net/occupants.ts), and a leader that counts its party by the list
 * waited for, then stopped over, members standing beside it. While one is missing the leader asks for the room again before it
 * decides: a bare Enter (the brief room, to a full status line only; execute_input) and, last, a silent read of the
 * room (`READ_ROOM`), which always tells it. A stuck door, a hidden exit or a trap (help only a member here can give) reads it once a visit (`recountRoom`).
 * Moving clears the hidden state (move.ts), so the fresh list has everyone who came in.
 */

import { ANSWER_TIMEOUT_MS } from "./travel/limits.js";

/** When the one bare Enter goes, after the wait began: members carried in with the leader are in by then. One on its own key later is found by the look. */
// cap: engineering one Enter a wait, once carried members are in
export const RECOUNT_AT_MS = 2_000;
/** After the last look is answered, this long for its room list to come in (the server sends changes on its 1 s tick). */
// cap: safety settle wait for the room list
export const RECOUNT_SETTLE_MS = 1_500;

/** A last look refused each time (the leader is confused) is asked again for this long after the first; then the wait ends as it stands. */
// cap: derived the 20 s a runner waits for any answer (ANSWER_TIMEOUT_MS)
const RECOUNT_REFUSED_MS = ANSWER_TIMEOUT_MS;

export class PartyRecount {
  private entered = false;
  private lookedAt: number | null = null;
  private firstAt = 0;
  private unread = 0;

  constructor(private readonly began: number) {}

  /** The one bare Enter is due. Counts it as sent. */
  enter(now: number): boolean {
    if (this.entered || now - this.began < RECOUNT_AT_MS) return false;
    return (this.entered = true);
  }

  /**
   * The last count: "look" once, "wait" while its list comes in, then "counted". The caller asks only once the line is answered.
   * `unread` (`GameState.unreadRooms`) went up since the look: it was refused and counted nobody, so it is asked again, for a while.
   */
  last(now: number, unread = 0): "look" | "wait" | "counted" {
    if (this.lookedAt !== null) {
      if (now - this.lookedAt < RECOUNT_SETTLE_MS) return "wait";
      if (unread <= this.unread || now - this.firstAt >= RECOUNT_REFUSED_MS) return "counted";
    } else this.firstAt = now;
    this.lookedAt = now;
    this.unread = unread;
    return "look";
  }
}
