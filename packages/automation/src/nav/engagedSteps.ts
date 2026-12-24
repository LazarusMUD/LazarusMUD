/**
 * SYS-platform-beta/client-runner-pure-modules slice 11: the engaged phase's choices (fighting back at a player, whether the run
 * opens fights, and what it does in a fight already under way) as pure functions over a plain input. `TravelRunner` keeps the
 * state (the player who attacked, the back-off counts, the party wait), asks the combat layer, and carries the step out.
 */

/** The run opens fights: a loop always; a trip only when it is set to fight everything (nav-travel-fight-all). */
export function runOpens(i: { loop: boolean; attacked: string }): boolean {
  return i.loop || i.attacked === "all";
}

export interface PvpStepIn {
  /** The player who attacked is in this room and the run is set to fight back at them. */
  answer: boolean;
  /** The character is in combat now. */
  inCombat: boolean;
  /** Attacks already sent at that player. */
  tries: number;
  /** Attacks sent before the run gives up. */
  maxTries: number;
}

/**
 * Fighting back at a player: "pass" (not answering one here), "hold" (the first answer is sent and the fight goes on),
 * "stop" (the game refused every try) or "attack" (send one more).
 */
export function pvpStep(i: PvpStepIn): "pass" | "hold" | "stop" | "attack" {
  if (!i.answer) return "pass";
  // The first answer switches to the player even in a fight with a monster; after that the fight goes on (autocombat).
  if (i.inCombat && i.tries > 0) return "hold";
  return i.tries >= i.maxTries ? "stop" : "attack";
}

/** Party members standing here who are not strangers; none outside a party. */
export function roomAllies(i: { party: boolean; roomPlayers: number; strangers: number }): number {
  return i.party ? i.roomPlayers - i.strangers : 0;
}

export interface EngagedStepIn {
  /** The run fights here (`aidsFight`). */
  fightBack: boolean;
  /** The crowd here is one to skip (asked only when the run fights back and is not cornered, outside a party wait). */
  crowd: boolean;
  /** Back-offs from this room's crowd so far, and the most allowed before the run stops. */
  backOffs: number;
  maxBackOffs: number;
  /** Foes this run can hurt, and foes nothing it fights with hurts. */
  foes: number;
  hopeless: number;
}

/**
 * In a fight already under way: "stop" (backed off this crowd too often), "backOff" (leave the crowd), "leave" (only foes
 * nothing hurts), "fight" (fight on; the combat layer picks the spell, weapon or verb) or "walk" (a trip set to keep walking:
 * leaving the room is the escape).
 */
export function engagedStep(i: EngagedStepIn): "stop" | "backOff" | "leave" | "fight" | "walk" {
  if (i.crowd) return i.backOffs >= i.maxBackOffs ? "stop" : "backOff";
  if (!i.fightBack) return "walk";
  if (i.foes === 0 && i.hopeless > 0) return "leave";
  return "fight";
}

/** The note while fighting on with nothing to send. */
export function fightingNote(i: { runDue: boolean; cornered: boolean; held?: boolean }): string {
  if (i.held) return "fighting on: held, can't move";
  return i.runDue && i.cornered ? "fighting on: no way out of this room" : "fighting";
}
