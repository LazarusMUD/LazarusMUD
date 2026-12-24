/**
 * SYS-platform-beta/runner-defend-first-foundation (owner s650): one priority order checked before every runner step.
 * 1 defend (attacked, or a hostile engages), 2 light (too dark to see and no sight: hold, never move), 3 recover (HP/mana by
 * the player's own marks), 4 obstacle work (search / picklock / bash / a trap), 5 move. An obstacle step yields to 1-3 and
 * resumes after at the same try (`mmud/docs/ideas/runner-defend-first.md`, "Foundation design").
 *
 * Pure: the runners (nav/travel.ts `TravelRunner`, automation/runner.ts `LoopRunner`) build the facts once per decision and ask
 * `may` before every line that is obstacle work or a move. The tier says what is due, never what the settings allow: Keep
 * Walking is not "defend" here (its answer to a blow is the walk itself, an escape), so the settings keep their meaning.
 */
export type Tier = 1 | 2 | 3 | 4 | 5;

export interface StepFacts {
  /** Fighting back is due: engaged, struck by a foe still here, or an unseen striker, on a run that fights back. */
  defend: boolean;
  /** The light step holds: too dark to see in, with a light rule of the character's own that is down (`darkHeld`). */
  dark: boolean;
  /** A rest or cure the player's own marks call for, here (nothing hostile in the room to break it). */
  recover: boolean;
  /** An obstacle chain is open for the step at hand (a door's tries, a refused step's retry list, a trap's search/disarm). */
  obstacle: boolean;
}

export const TIER_NAMES: Readonly<Record<Tier, string>> = { 1: "defend", 2: "light", 3: "recover", 4: "obstacle", 5: "move" };

/** The highest tier that is due; none = move. */
export function stepOrder(f: StepFacts): Tier {
  if (f.defend) return 1;
  if (f.dark) return 2;
  if (f.recover) return 3;
  if (f.obstacle) return 4;
  return 5;
}

/**
 * What a line is, for `may`:
 *  - escape: a move away from harm (the low-HP flee, a back-off, Don't Fight, Walk Away walking on under blows, out of a room that hurts).
 *    Always allowed: escaping is defending, and outranks the light hold (no flee command: escape = move a direction).
 *  - retreat: a move to somewhere to recover (the D7 walk back to the last empty room). Never in a dark hold: rest in place.
 *  - obstacle: a door, retry or trap line, the chain's own move through included. Only once 1-3 are clear.
 *  - move: a route step. Only when nothing else is due.
 */
export type StepKind = "escape" | "retreat" | "obstacle" | "move";

export function may(tier: Tier, kind: StepKind): boolean {
  switch (kind) {
    case "escape":
      return true;
    case "retreat":
      return tier !== 2;
    case "obstacle":
      return tier >= 4;
    case "move":
      return tier === 5;
  }
}
