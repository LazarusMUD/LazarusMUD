/**
 * Outnumbered fights (`SYS-platform-beta/solo-crowd-limit`, owner s514). A run (a player's or a bot's) does not start a
 * fight it is outnumbered in: more hostile monsters here than `crowdCap` plus one for each party member here. Count only
 * (owner s732, `SYS-platform-beta/crowd-skip-blows-check-party-blind`): the known-blows check (hardest hits over half the HP
 * left) is gone, as in MegaMud the number decides; a run's own run mark covers the blows (players' `runBelow`, bots'
 * `runBeforeHardestHit`). Everyone gets it, room spell or not: a room spell does not kill a room in a round or two (owner
 * s514). `crowdCap` 0 turns it off. The same count holds in a fight already under way (the run backs off).
 */
// cap: owner s514: a run alone fights up to 3 at once until the player changes it
export const DEFAULT_CROWD_CAP = 3;
export interface CrowdView {
  /** Hostile monsters here the run would fight, one entry each (the occupants list keeps duplicates). */
  foes: readonly string[];
  /** Party members in the room with this character. */
  allies: number;
}

/** Why this fight is skipped (the chip's note), or null to fight. */
export function crowdSkip(v: CrowdView, crowdCap: number): string | null {
  if (!(crowdCap > 0) || v.foes.length === 0) return null;
  const n = v.foes.length;
  return n > crowdCap + Math.max(0, v.allies) ? `skipped: ${n} monsters here` : null;
}
