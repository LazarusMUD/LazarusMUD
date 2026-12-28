/** A player's autocombat round: the helpers around its swings. Moved whole from combat/autocombat.ts (SYS-platform-beta/file-splits); that file's header holds the sources. */
import { AttackType, MAX_SWINGS } from "../../types/common.js";
import type { AttackResultData, Player } from "../../types/player.js";
import type { ItemTemplate } from "../../types/templates.js";
import { isMartialAttackType } from "../fighter.js";
import type { Rng } from "../resolve.js";
import { genrnd } from "../resolve.js";

/**
 * `attack_user_monster`'s autocombat round, after the fighter builds and before the swings: the swinger is no
 * longer hidden or sneaking. The attack command clears both itself, except for a backstab, which stays hidden until this round.
 */
export function roundUnhides(player: Player): void {
  player.hidden = false;
  player.sneaking = false;
}

/**
 * The wielded weapon after an applied hit that left the monster alive (attack_user_monster), not for a punch
 * kick or jumpkick: ability 8 (Steal HP) on the weapon heals the swinger by the hit's damage, capped at the maximum. Ability 114
 * (Auto Use) follows it: combat/weaponAutoUse.ts `autoUseAfterLock`.
 */
export function weaponBranch(player: Player, weapon: ItemTemplate | null, attack: AttackResultData, roundType: AttackType): void {
  if (!weapon || isMartialAttackType(attack.attackType ?? roundType)) return;
  if (weapon.abilities.some((a) => a.id === 8)) player.hp = Math.min(player.hp + attack.damage, player.maxHp);
}

/** The autocombat round's swing count: the energy pool over the swing cost, capped at MAX_SWINGS (a 0 cost swings the cap). */
/** `_ATTACK_USER_MONSTER` 27125: a swinger below 1 HP or afraid (+0x7ae & 0x80, ability 60) swings nothing. */
export function swingRefused(player: Pick<Player, "hp" | "afraid">): boolean {
  return player.hp < 1 || player.afraid === true;
}

export function swingCount(energy: number, cost: number): number {
  return cost > 0 ? Math.min(MAX_SWINGS, Math.floor(energy / cost)) : MAX_SWINGS;
}

/**
 * The draws after a player's round that left the monster alive (replay only: every one is an alignment draw). The DLL's swing
 * loop (`_ATTACK_USER_MONSTER`) runs the descriptor + fighter rebuild (21D7) after every applied swing
 *  and tests the swing counter at the loop top. Short of the cap (F-073), the next iteration's `_CALCULATE_ATTACK`
 * runs before its energy test fails: the phantom swing (`phantom`, after its 21D7); with no swing at all that is the
 * round-start 21D7 (27322) and the same `_CALCULATE_ATTACK`. At the cap (F-222) only the trailing 21D7 is drawn.
 * Driven: combat/enslaveDraws.drivenTrace.test.ts (rnd-*-en200 / -en6000); live F-073: club-vs-dummy-e2e.
 */
export function roundTailDraws(rng: Rng, numSwings: number, phantom: () => void): void {
  genrnd(rng, 0, 100); // descriptor (21D7)
  if (numSwings < MAX_SWINGS) phantom();
}
