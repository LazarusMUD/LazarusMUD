/** A line the player's rules want typed now: a fight or a hostile monster here, a room to leave, a wound to run from. */

import { isSilentRead } from "./readPack.js";
import { TypedLines } from "./typedLines.js";

export const urgentNow = (s: { hostile: boolean; inCombat: boolean; leaving?: boolean; hurt?: boolean }): boolean =>
  s.hostile || s.inCombat || s.leaving === true || s.hurt === true;

/** What a run does this step: `free` nothing holds it; `try` decide as usual and type that line; `look` type `l`; `wait` type nothing. */
export type CannotActStep = "free" | "try" | "look" | "wait";

/**
 * SYS-platform-beta/automation-cannot-act-hold: an ability-71 effect (`_CHECK_CONFUSION`, engine player/confusion.ts, F-156:
 * paralysis, sleep, stun, confusion...) eats a typed command and says so (`CANNOT_ACT_LINES`, `GameState.cannotAct`). No vanilla
 * spell or item removes ability 71. The refusal costs a second of delay whatever the line was, and the player can't see whether
 * the next will be refused too, so the line that finds out is the most useful one (SYS-platform-beta/nav-confused-still-tries-to-leave):
 * with something urgent (`urgentNow`) the run decides as usual, one line at a time, each once the last is answered. With nothing
 * urgent it types only a look (`l`) each `CANNOT_ACT_LOOK_MS`. A line that went through, or the wear-off line, clears the state.
 */
/** A line of ours the game refused, and what takes back what typing it marked (`TypedLines`). */
export interface EatenLine {
  text: string;
  back?: () => void;
}

/**
 * Whether the game refused a line of ours that is done, so its answer taught nothing. A silent read has no refusal line of its own:
 * `GameState.unreadRooms` went up since it was sent (`unread`). A typed line is named by its number.
 */
export const lineRefused = (sent: { text: string; line: number; unread: number }, v: { unreadRooms?: number; refusedLines?: readonly number[] }): boolean =>
  isSilentRead(sent.text) ? (v.unreadRooms ?? 0) > sent.unread : v.refusedLines?.includes(sent.line) === true;

export class CannotActWatch {
  /** `typed`: the runner's, shared with its layers (no default: a watch with its own would never end a mark). */
  constructor(private readonly typed: TypedLines) {}

  private held = false;
  private typedAt = -Infinity;
  /** The lines typed and not yet answered. */
  private open: (EatenLine & { line: number })[] = [];

  /** Whether a hold is on (from the last `step`). */
  get holding(): boolean {
    return this.held;
  }

  /** Every line the runner types: its number on the connection. */
  sent(text: string, line: number, now: number): void {
    if (isSilentRead(text)) return; // no line of the game's: nothing can refuse it
    this.open.push({ line, text, back: this.typed.of(text) });
    this.typedAt = now;
  }

  /**
   * `eaten`: the lines of ours the game refused since the last step, so none counts as a try that failed. Each by its own answer
   * (`refusedLines`): one that went through beside a refused one is not eaten, and one refused just before the hold ended is
   * (SYS-platform-beta/refused-cure-item-not-retried). A view without them: every line answered while the state is on.
   */
  step(v: { cannotAct?: boolean; refusedLines?: readonly number[]; linesDone: number }, urgent: () => boolean, now: number): { act: CannotActStep; eaten: EatenLine[] } {
    this.typed.clear();
    const answered = this.open.filter((o) => o.line <= v.linesDone);
    this.open = this.open.filter((o) => o.line > v.linesDone);
    const eaten = answered.filter((o) => v.refusedLines?.includes(o.line) ?? v.cannotAct === true).map(({ text, back }) => ({ text, back }));
    if (v.cannotAct !== true) {
      this.held = false;
      return { act: "free", eaten };
    }
    if (!this.held) this.typedAt = now;
    this.held = true;
    if (now - this.typedAt >= CANNOT_ACT_LOOK_MS) return { act: "look", eaten };
    return { act: this.open.length === 0 && urgent() ? "try" : "wait", eaten };
  }
}

/**
 * Whether this character can't move now, whatever the cause: down, an ability-71 refusal (paralysis, sleep, stun, confusion), or
 * held (`HeldWatch`, ability 74). The one answer for a typed exit's `ready` (partyExit.ts) and for what a member tells its leader
 * (SYS-platform-beta/run-cannot-move-hold). The runs wait out each cause in place: down sends nothing, ability 71 only what
 * `CannotActWatch` lets through, held sends no move (`HELD_PROBE_MS`).
 */
export const cannotMove = (s: { hp: number; maxHp: number; cannotAct: boolean }, held: boolean): boolean =>
  held || s.cannotAct || (s.maxHp > 0 && s.hp < 1);

/** How often a held run with nothing urgent looks again: each refused line costs a second of delay (`_ADD_DELAY(usr, 1)`), so not every step. */
// cap: internal each refused line costs a second of delay, so 5 s rides it out
export const CANNOT_ACT_LOOK_MS = 5_000;

/** The runs' note while held (plain words, client-style-guide). */
export const CANNOT_ACT_NOTE = "can't act: waiting for it to wear off";
/** The runs' and auto-combat's note while the character is down. */
export const DOWN_NOTE = "down: waiting for aid";
/** The runs' note while held (ability 74): no move is sent, everything else goes on. */
export const HELD_NOTE = "held, can't move: waiting";

/**
 * Held by the game's own line: the wear-off line (`GameState.freedLines`) ends it at once. A hold that ended with no
 * such line seen is found out by one move each `HELD_PROBE_MS`.
 */
// cap: safety probe (30 s) for a hold whose wear-off line never came
export const HELD_PROBE_MS = 30_000;
