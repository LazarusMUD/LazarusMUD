import type { FighterStruct, Player } from "../types/player.js";
import type { MonsterTemplate } from "../types/templates.js";
import type { MonsterInstance } from "../types/world.js";
import { AttackType } from "../types/common.js";
import { dllLine } from "../originals/text.js";
import { s16, u16 } from "../util/int16.js";

/**
 * The SMASH knock-down (F-239, SYS-backstab/smash-stun). One producer, four consumers, all on the monster's +0x120 bit 8
 * (`AMF_DOWN`) and its +0x15A counter (`downrounds`, the engine's `downRounds`):
 *   - producer: an applied smash blow that leaves the monster alive (attack_user_monster)
 *   - the player round's start and each monster strike
 *   - the FAST-tick monster pass (fast_update_monster) and `_MOVE_MONSTER`.
 */
export const AMF_DOWN = 0x08;
/** `smashrounds`: rounds a smashed monster stays down. */
export const SMASH_ROUNDS = 15;
/** `smashpenalty`: taken from a downed fighter's AV and DV. */
export const SMASH_PENALTY = 35;

/** The knock-down line (ANSI_LTRED), to the room first and then the swinger. */
export const smashedText = (name: string): string => `\x1b[1;31m${dllLine("1148:ea9", name)}`;
/** The getting-up line (ANSI_BROWN) of every consumer that tells it (:3476). */
export const risesText = (name: string): string => `\x1b[0;33m${dllLine("1130:1730", name)}`;

export const isDown = (m: MonsterInstance): boolean => ((m.flags120 ?? 0) & AMF_DOWN) !== 0;

/**
 * One count of the down counter (every consumer runs the same three lines): --rounds, and at 0 or below the bit clears.
 * Returns true when the monster got up. The counter is a signed word. Only `_MOVE_MONSTER`'s count also sets the dirty byte
 * (+0x135); the fast pass's does not (driven fast-update.csv A-nolock-held-*).
 */
export function countDown(m: MonsterInstance): boolean {
  m.downRounds = s16((m.downRounds ?? 0) - 1);
  if (m.downRounds > 0) return false;
  m.flags120 = (m.flags120 ?? 0) & ~AMF_DOWN;
  return true;
}

/** A downed fighter's AV (word 0, `accuracy`) and DV (word 1, `defense`) lose the penalty, floored at 0 (signed compare). */
export function penalise(f: FighterStruct): FighterStruct {
  const less = (v: number) => (v < SMASH_PENALTY ? 0 : v - SMASH_PENALTY);
  return { ...f, accuracy: less(f.accuracy), defense: less(f.defense) };
}

/**
 * The player round's start, after both fighters are built: a downed monster counts down; still down, the
 * defender words the round's FIRST blow reads are penalised (the fighters are rebuilt after every blow, so later
 * blows see the plain words). `rose` = it got up this round (the caller tells the swinger, then the room).
 */
export function downAtPlayerRound(m: MonsterInstance, defender: FighterStruct): { rose: boolean; firstDefender?: FighterStruct } {
  if (!isDown(m)) return { rose: false };
  if (countDown(m)) return { rose: true };
  return { rose: false, firstDefender: penalise(defender) };
}

/** A monster strike: the same count per strike, the penalty on the striker's own AV / DV. */
export function downAtMonsterStrike(m: MonsterInstance, attacker: FighterStruct): { rose: boolean; attacker: FighterStruct } {
  if (!isDown(m)) return { rose: false, attacker };
  if (countDown(m)) return { rose: true, attacker };
  return { rose: false, attacker: penalise(attacker) };
}

/**
 * The producer: after an applied blow of a SMASH round that left the monster alive, STR + level above the
 * monster's +0x8 (copied from the template's ExpMulti at generation) + its magic resistance + 30, compared unsigned (ja at
 * 9:4C3A), knocks it down for `SMASH_ROUNDS`. The caller asks only after a blow that left it alive (`resolveRound`'s `afterLock`).
 * True = knocked (the caller tells the room, then the swinger).
 */
export function smashKnockDown(player: Player, monster: MonsterInstance, template: MonsterTemplate, attackType: AttackType): boolean {
  if (attackType !== AttackType.Smash) return false;
  const pow = u16(player.stats.str + player.level);
  const res = u16(template.expMulti + template.magicResist + 30);
  if (pow <= res) return false;
  monster.flags120 = (monster.flags120 ?? 0) | AMF_DOWN;
  monster.downRounds = SMASH_ROUNDS;
  return true;
}
