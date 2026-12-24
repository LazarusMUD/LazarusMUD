/**
 * SYS-platform-beta/client-runner-pure-modules slice 12: the start phase's choices (the hard stops, the dark notice, what the
 * room teaches the run's memory, being hit here, and whether a run is due) as pure functions over a plain input. `TravelRunner`
 * keeps the state (the last room and HP, the memory lists, the flee, the pause), syncs with the view and carries the step out.
 */

/** The hard stops before anything else: the room isn't known, or the character is down. */
export function hardStop(i: { room: string | null | undefined; hp: number; maxHp: number }): "noRoom" | "down" | null {
  if (!i.room) return "noRoom";
  if (i.maxHp > 0 && i.hp <= 0) return "down";
  return null;
}

/** A player attacked and the run is not set to fight back at them: the run stops (a player who only walks in stops nothing). */
export function pvpStops(i: { attacker: string | null; playerAttacked: string }): boolean {
  return i.attacker !== null && i.playerAttacked !== "fight";
}

/** The dark notice shows once the room got darker than when the run began, and only once. */
export function darkNotice(i: { dark: number; base: number; shown: boolean }): boolean {
  return i.dark > i.base && !i.shown;
}

/**
 * Rooms seen empty, newest last, at most `cap`: a room with no monsters and no harm of its own joins (moved to the end if
 * already there). A room whose own spell hurts is never somewhere to back off to and rest.
 */
export function emptySeen(i: { seen: readonly string[]; room: string; monsters: number; harm: boolean; cap: number }): string[] | null {
  if (i.monsters > 0 || i.harm) return null;
  return [...i.seen.filter((r) => r !== i.room), i.room].slice(-i.cap);
}

/** The hostile mark on this room: set while something hostile is here, cleared once the room has no monsters at all. */
export function hostileMark(i: { hostile: number; monsters: number }): "set" | "clear" | "keep" {
  if (i.hostile > 0) return "set";
  return i.monsters === 0 ? "clear" : "keep";
}

export interface HitIn {
  /** The character is still in the room the run last knew (no move since). */
  same: boolean;
  /** HP at the last decision (-1 before the first), and now. */
  lastHp: number;
  hp: number;
  /** Hostile monsters here. */
  hostile: number;
  /** This room's own spell hurts. */
  harm: boolean;
  /** A listed monster here swung at the player (hit or miss). */
  striker: boolean;
  /**
   * The game refused a rest as too sick and no rest has taken since (`CombatLayer.tooSick`): a hurt with nothing hostile in
   * sight is a hurt over time (the poison's tick, a drain that prints nothing), not an unseen attacker's
   * (SYS-platform-beta/runner-sick-rest-back-into-fight: each such hurt started a new run, back toward the monsters).
   */
  sick?: boolean;
  /**
   * No game line came since the last decision (the HP fell on a prompt alone): a hurt over time that prints nothing (a monster's
   * burn still ticking after the fight was left), not an unseen attacker, whose blow prints a line even in a dark room
   * (SYS-platform-beta/nav-volcano-rest-wander: each silent burn tick started a new run, back and forth between two rooms).
   */
  silent?: boolean;
}

/**
 * Being attacked here (D6): hurt with something hostile here, or a listed monster's blow (tester #58: one that only missed).
 * `hurtUnseen`: hurt in this room with nothing hostile in sight, no room harm, not too sick to rest and with a line that came
 * with the hurt (a dark room, an unseen attacker).
 */
export function hitHere(i: HitIn): { attacked: boolean; hurtUnseen: boolean } {
  const hurt = i.same && i.lastHp >= 0 && i.hp < i.lastHp;
  return { attacked: (hurt && i.hostile > 0) || i.striker, hurtUnseen: hurt && i.hostile === 0 && !i.harm && !i.sick && !i.silent };
}

/** The prompt line (`[HP=64 (Resting) ]:`, MA/KAI optional), which the game sends on its own when HP changes. */
const PROMPT_LINE = /^\[HP=-?\d+(?:[\s/]+(?:MA|KAI)=-?\d+)?(?:\s+\([^)\]]*\))?\s*\]:\s*$/;

/**
 * Nothing but prompts since the last decision (`HitIn.silent`): the HP moved with no line saying why. Empty counts as silent.
 */
export function promptsOnly(lines: readonly string[]): boolean {
  return lines.every((l) => PROMPT_LINE.test(l.trim()));
}

export interface FleeIn {
  /** The combat layer's run mark is passed and no fight heal is due. */
  runDue: boolean;
  /** No way out of this room (a key fight's room). */
  cornered: boolean;
  fleeing: boolean;
  hostile: number;
  inCombat: boolean;
  hurtUnseen: boolean;
}

/** Low on HP with something to run from: run until a room has nothing hostile (the recovery step then rests). */
export function fleeDue(i: FleeIn): boolean {
  return i.runDue && !i.cornered && !i.fleeing && (i.hostile > 0 || i.inCombat || i.hurtUnseen);
}

/** Leave on Sight is checked only on a run under way, not already fleeing, with a way out. */
export function leaveChecked(i: { running: boolean; fleeing: boolean; cornered: boolean }): boolean {
  return i.running && !i.fleeing && !i.cornered;
}

/**
 * Leave on Sight on a loop (SYS-platform-beta/skip-boss-through-room-loops): whether the room may be one of the lap's, so the way
 * out is judged after the move in flight lands (`leaveWay`). True on the lap, and on the last step of the walk to it.
 */
export function leaveNearLap(i: { loop: boolean; leg: string; landing: boolean; last: boolean }): boolean {
  return i.loop && (i.leg === "loop" || (i.leg === "approach" && i.landing && i.last));
}

/**
 * Which way Leave on Sight leaves: "on" by the lap's next step when the run is on its lap here (owner rule 3: the lap still
 * passes through, and it always ends), else "back" by the flight toward a room seen empty.
 */
export function leaveWay(i: { lap: boolean; stepFromHere: boolean }): "on" | "back" {
  return i.lap && i.stepFromHere ? "on" : "back";
}
