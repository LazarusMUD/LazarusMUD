/**
 * SYS-platform-beta/nav-jump-agility-needs-st (owner s638). A jump's odds need the character's Agility, which only the stat
 * screen shows. Travel sends `st` once on its own and hides that one reply from the terminal, so the player's screen holds
 * only what they asked for. The client sends the player's own command and shows nothing the game didn't say; the screen is
 * only held back.
 *
 * What is hidden: the first stat screen to arrive on the connection after the client armed it, within QUIET_MS. A frame is
 * the stat screen when a line of it is the strength-and-agility row (the one `statAgility` reads), so any other
 * frame (a fight line, a room) is shown as it comes. After the screen, or after QUIET_MS with none, nothing stays hidden.
 * The stream parsers read the socket's frames themselves and still see the screen; only the terminal's write is skipped.
 * Hiding the whole frame is safe because the engine sends the `st` reply as a frame of its own: every other line (a room
 * broadcast, a tell) is its own frame, and the edge and the resume replay keep frames as sent (engine net/statFrameAlone.test.ts).
 */

import { statAgility } from "@lazarus/automation/model/stream/matchers";

/** How long after the client's `st` its reply may still be hidden. */
// cap: engineering quiet spell before a reply
export const QUIET_MS = 5_000;

/** A frame is the stat screen when a line of it is the strength-and-agility row (role `statStrength`, read by matchers.ts). */
const isStatScreen = (text: string): boolean => text.split(/\r\n|\r|\n/).some((l) => statAgility(l) !== null);
// eslint-disable-next-line no-control-regex
const ANSI_RE = /\x1b\[[0-9;]*[A-Za-z]/g;

const armed = new WeakMap<object, number>();

/** The connection's next stat screen is hidden, if it arrives before `now + QUIET_MS`. */
export function armQuietStat(ws: object, now: number = Date.now()): void {
  armed.set(ws, now + QUIET_MS);
}

/** Whether this narrative frame is the armed stat screen, to be left out of the terminal. Disarms on the screen or on timeout. */
export function hidesQuietStat(ws: object, text: string, now: number = Date.now()): boolean {
  const until = armed.get(ws);
  if (until === undefined) return false;
  if (now > until) {
    armed.delete(ws);
    return false;
  }
  if (!isStatScreen(text.replace(ANSI_RE, ""))) return false;
  armed.delete(ws);
  return true;
}

/**
 * Whether Travel may send its own `st` now: Agility is unknown, it has not asked since (a reply with no Agility line must
 * not make it ask again), and the game is free to answer: not in a fight, not in a modal editor, no run walking.
 */
export function mayAskStat(s: { agility: number | undefined; asked: boolean; inCombat: boolean; editorOpen: boolean; running: boolean }): boolean {
  return s.agility === undefined && !s.asked && !s.inCombat && !s.editorOpen && !s.running;
}
