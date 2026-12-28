/**
 * SYS-platform-beta/client-runner-pure-modules slice 10: the fight-aids phase's choices (which in-fight aids this run may ask
 * for, what counts as this round's cast, and the notes it shows) as pure functions over a plain input. `TravelRunner` keeps
 * the order of the aids, asks the combat, party and buff layers, and carries the step out (the cast flag, tells, commands).
 */

/** The run fights here: a loop always; a trip unless it is set to keep walking when attacked. */
export function aidsFight(i: { loop: boolean; attacked: string }): boolean {
  return i.loop || i.attacked !== "walk";
}

export interface AidGatesIn {
  /** A heal is due or held this round (the fight heal came first). */
  heal: boolean;
  /** The run fights here (`aidsFight`). */
  fights: boolean;
  /** In a fight, or a spell would open one here (`CombatLayer.ownCastDue` for your own cures, `castDue` for a member's). */
  inFight: boolean;
  /** A self-cure spell is due or held this round. */
  cure: boolean;
}

/** Which aids the run may ask for after the fight heal, in the runner's order. */
export interface AidGates {
  /** A heal item (no heal spell due, a fighting run). */
  healItem: boolean;
  /** Your own poison cure spell (no heal due, in a fight the run fights). */
  cure: boolean;
  /** A cure item (no heal or cure spell, a fighting run, in a fight). */
  cureItem: boolean;
  /** A member's heal or cure (no heal or cure spell of yours, a fighting run, in a fight). */
  mate: boolean;
}

export function aidGates(i: AidGatesIn): AidGates {
  const free = i.fights && !i.heal;
  return { healItem: free, cure: free && i.inFight, cureItem: free && !i.cure && i.inFight, mate: free && !i.cure && i.inFight };
}

/** This round's cast: the heal (sent or held); else a held cure or member heal counts as one ("hold"); else none. */
export function roundCast<H>(heal: H | null, cure: boolean, mate: boolean): H | "hold" | null {
  return heal ?? (cure || mate ? "hold" : null);
}

/** The note for an aid sent in a fight. */
export const inFight = (what: string): string => `${what} in the fight`;
