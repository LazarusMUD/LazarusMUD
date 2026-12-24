import { AttackResult, AttackType } from "../types/common.js";
import type { MonsterTemplate } from "../types/templates.js";
import type { MonsterInstance } from "../types/world.js";
import {
  type MonsterAbilityData,
  NO_ALIGNMENT_CLASS,
  buildMonsterFighter,
  getMonsterAbilityValue,
  monsterAlignmentClass,
  monsterHasAbility,
} from "./fighter.js";
import { type Rng, genrnd, resolveAttack } from "./resolve.js";
import { instanceKillExp } from "./killCredit.js";
import { dllLine } from "../originals/text.js";
import { s16 } from "../util/int16.js";


/** The room lines' colours and formats (DS 1140, PRF'd before the `SPRINTF` into, `_TELL_ROOM`'d to all). */
const HIT = "\x1b[1;31m";
const MISS = "\x1b[0;36m";
const GLANCE = "\x1b[0;31m";
const KILL = "\x1b[1m\x1b[37m";
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1); // `TOUPPER` on the buffer's first byte

export interface MonsterMonsterAttack {
  /** The swing's `_CALCULATE_ATTACK` result (its draws are spent even when the energy cannot pay for it). */
  result: AttackResult;
  /** False: the energy check after the draws failed, nothing applied. */
  applied: boolean;
  /** HP taken from the defender (the roll capped at its HP, signed: a defender below 0 is raised to 0). */
  damage: number;
  /** `_CHECK_KILL_MONSTER` found the defender at 0 HP or below: the caller runs the death pipeline. */
  killed: boolean;
  /** The kill's exp (the defender fighter's words [4],[5] = instance +0x8 x +0x10e = ExpMulti x Experience), 0 without a hit. */
  exp: number;
  /** The room line, minus the kill (which needs the death line first): to the defender's room. */
  line?: string;
  /** The kill line, to the attacker's room, after the defender's death line. */
  killLine?: string;
}

/**
 * `_ATTACK_MONSTER_MONSTER(attacker, defender)`, one swing of a monster at a monster: the pet's swing when its
 * owner fights a monster (the hunting caller, = `do_monster_combat`'s `mon->hunting` branch, is `huntStep` in world/hunting.ts: SYS-monster-ai/hunting-monster-branch).
 * Driven: scripts/dll-driver/configs/attack_monster_monster.json (combat/monsterVsMonster.drivenTrace.test.ts).
 *
 * Nothing (null, no draw) when the attacker's energy (+0x16) is below its maximum (+0x112) or it has ability 60. Otherwise the
 * attacker's slot 0 (`_MOVE_MONSTER_TO_FIGHTER(att, 0, own alignment class)`) swings at the defender (`(def, 0, 0xff)`) under
 * attack type 5; an energy cost above the energy applies nothing. Then: energy -= cost, the defender's HP -= the damage capped at
 * its HP, +0x14 raised to 0 when negative, both dirty. A defender left above 0 HP: a hit of 1+ damage costs the attacker
 * `GENRDN(1, v+1)` HP for the defender's ability 72 (`v`; capped at the attacker's maximum, never a death check), then one room line.
 * A defender at 0 or below, whatever the swing did: the kill line (the death pipeline is the caller's). Mutates both instances.
 */
export function attackMonsterMonster(
  attacker: MonsterInstance,
  attackerTemplate: MonsterTemplate,
  defender: MonsterInstance,
  defenderTemplate: MonsterTemplate,
  rng: Rng,
  abilityData: MonsterAbilityData = {},
): MonsterMonsterAttack | null {
  if (attacker.energy < (attacker.maxEnergy ?? attackerTemplate.maxEnergy)) return null;
  if (monsterHasAbility(60, attacker, attackerTemplate, abilityData)) return null;
  const att = buildMonsterFighter(attacker, attackerTemplate, 0, { ...abilityData, attackerAlignClass: monsterAlignmentClass(attackerTemplate.alignment) });
  const def = buildMonsterFighter(defender, defenderTemplate, 0, { ...abilityData, attackerAlignClass: NO_ALIGNMENT_CLASS });
  const swing = resolveAttack(att, def, AttackType.Normal, rng);
  const out: MonsterMonsterAttack = { result: swing.result, applied: false, damage: 0, killed: false, exp: 0 };
  if (att.energyCost > attacker.energy) return out;
  out.applied = true;
  attacker.energy -= att.energyCost;
  const damage = Math.min(swing.damage, defender.hp);
  out.damage = damage;
  defender.hp = s16(defender.hp - damage);
  if (defender.poisonDamage < 0) defender.poisonDamage = 0; // result word [3] is 0 from `_CALCULATE_ATTACK`
  attacker.dirty = true;
  defender.dirty = true;
  const hit = swing.result === AttackResult.Hit || swing.result === AttackResult.Critical;
  // `_CALCULATE_ATTACK` copies the defender fighter's exp words only on a hit (damage >= 1 after DR)
  if (hit && swing.damage >= 1) out.exp = instanceKillExp(defender, defenderTemplate); // the defender fighter's expval: instance copies
  const drain = () => {
    const v = getMonsterAbilityValue(72, defender, defenderTemplate, abilityData);
    if (v === 0) return;
    attacker.hp = s16(attacker.hp - genrnd(rng, 1, s16(v + 1) < 1 ? 1 : s16(v + 1)));
    if (attacker.maxHp < attacker.hp) attacker.hp = attacker.maxHp;
  };
  const a = attacker.name;
  const d = defender.name;
  if (defender.hp <= 0) {
    // The kill branch reads ability 72 too, after `_CHECK_KILL_MONSTER` has cleared the defender's record: it finds
    // 0 and draws nothing (driven: ddrain-*-kill).
    out.killed = true;
    out.killLine = `${KILL}${cap(dllLine("1148:106e", a, d))}`;
    return out;
  }
  if (damage >= 1) {
    drain();
    out.line = `${HIT}${cap(dllLine("1148:1082", a, d))}`;
  } else if (swing.result === AttackResult.Dodge) out.line = `${MISS}${cap(dllLine("1148:10bf", d, a))}`;
  else if (swing.result === AttackResult.Miss) out.line = `${MISS}${cap(dllLine("1148:10e2", a, d))}`;
  else out.line = `${GLANCE}${cap(dllLine("1148:1098", a, d))}`;
  return out;
}
