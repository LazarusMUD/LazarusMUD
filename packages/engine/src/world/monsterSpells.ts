import type { GameData } from "../types/templates.js";
import type { MonsterInstance } from "../types/world.js";
import type { SpellTemplate } from "../types/templates.js";
import type { Direction } from "../types/common.js";
import type { Rng } from "../util/rng.js";
import { s16, u16 } from "../util/int16.js";

/** Ability 6, Enslave Creature: the id `_CAST_MONSTER_TARGET` (castMonsterTarget.ts) gives a monster +0x120 bit 0 for. */
const ABILITY_ENSLAVE = 6;
/** The ability ids the two scans below act on; every other id (table entry or not) jumps to the scan's next slot. */
const ABILITY_DAMAGE = 1;
const ABILITY_ENERGY = 11;
const ABILITY_HEAL = 18;
const ABILITY_POISON = 19;
const ABILITY_CURE_POISON = 20;
const ABILITY_FEAR = 60;


/** The value both scans use for an ability slot (`+0xa5+2k`, else the slot's power:). */
const abilityValue = (a: { value: number }, power: number): number => (a.value !== 0 ? a.value : power);

/**
 * What the id-60 handler of `_PERFORM_ROUTINE_SPELL_MONSTER_UP` needs from the world: the roll's RNG, the
 * `_PICK_VALID_RANDOM_DIRECTION` of the monster's room (its own draws) and `_MOVE_MONSTER(id, dir, -1, 0)`, the wander leg's
 * own call (world/wander.ts `monsterSpellMover`).
 */
export interface MonsterSpellMover {
  rng: Rng;
  pickDirection(m: MonsterInstance): Direction | null;
  move(m: MonsterInstance, direction: Direction): void;
}

/**
 * `_PERFORM_SPELL_TERMINATION_MONSTE`: walks ALL ten ability slots (the Ghidra `return` is wrong: every
 * handler ends `jmp 0xc60e`, the next slot; an empty slot is id 0, a table no-op, so a gap never stops the scan). Each slot's
 * value is its own, else the spell slot's `power`; the id is looked up in the 31-word table at
 * (ids 0-24, 26, 53, 105, 106, 150, 178; handlers at +0x3e). Two of them act (disassembled with scripts/ne-disasm.py, driven
 * by medium_update_monster_routine.json); the other 29 and every id outside the table do nothing:
 * - 6 (Enslave ending): the dirty byte +0x135, the lock name (+0x1a), +0x114 and +0x120 bit 0 cleared.
 * - 19 (Poison ending): the dirty byte, +0x14 (`poisonDamage`) -= the value, a negative result set to 0.
 */
export function performSpellTerminationMonster(m: MonsterInstance, spell: Pick<SpellTemplate, "abilities">, power: number): void {
  for (let k = 0; k < Math.min(10, spell.abilities.length); k++) {
    const a = spell.abilities[k];
    if (a.id === ABILITY_ENSLAVE) {
      m.dirty = true;
      m.aggroTarget = null;
      m.lostTargetCounter = 0;
      m.flags120 = (m.flags120 ?? 0) & ~1;
    } else if (a.id === ABILITY_POISON) {
      m.dirty = true;
      m.poisonDamage = s16(m.poisonDamage - abilityValue(a, power));
      if (m.poisonDamage < 0) m.poisonDamage = 0;
    }
  }
}

/**
 * `_PERFORM_ROUTINE_SPELL_MONSTER_UP`: the per-tick effect of one monster spell slot. Like the
 * termination it walks all ten ability slots (value as above, `power` the spell slot's) through the 32-word table at
 * (ids 0-24, 26, 53, 60, 105, 106, 150, 178; handlers at +0x40). Five handlers act (disassembled, driven by
 * medium_update_monster_routine.json); the other table ids and the ids outside it do nothing:
 * - 1 (c3da, damage): the dirty byte, hp -= value.
 * - 11 (c408, energy): +0x16 (`energy`) += value, then capped at +0x112 (`maxEnergy`) by an UNSIGNED compare (`jbe`), so a
 *   sum that went negative becomes the max. The dirty byte is not set here.
 * - 18 (c441, heal): the dirty byte, hp += value (no cap at the max).
 * - 20 (c455, cure poison): only when `+0x14 - value` is below `+0x14` (signed): the dirty byte, +0x14 -= value, a negative
 *   result set to 0.
 * - 60 (c384, fear): GENRDN(0, 100) < value (signed) draws `_PICK_VALID_RANDOM_DIRECTION` of the monster's room; a pick
 *   other than -1 is `_MOVE_MONSTER(id, pick, -1, 0)`. Unlike the wander leg it does not compare the pick with the last
 *   direction (+0x12a) and has no pass cap or confusion test. The move needs `mover`.
 * Which ids a shipped spell can put on a monster is pinned by monsterSpells.census.test.ts (11 and 20 have no producer).
 */
export function performRoutineSpellMonster(
  m: MonsterInstance,
  spell: Pick<SpellTemplate, "abilities">,
  power: number,
  mover?: MonsterSpellMover,
): void {
  for (let k = 0; k < Math.min(10, spell.abilities.length); k++) {
    const a = spell.abilities[k];
    const si = s16(abilityValue(a, power));
    switch (a.id) {
      case ABILITY_DAMAGE:
        m.dirty = true;
        m.hp = s16(m.hp - si);
        break;
      case ABILITY_ENERGY:
        m.energy = s16(m.energy + si);
        if (u16(m.energy) > u16(m.maxEnergy)) m.energy = m.maxEnergy;
        break;
      case ABILITY_HEAL:
        m.dirty = true;
        m.hp = s16(m.hp + si);
        break;
      case ABILITY_CURE_POISON:
        if (s16(m.poisonDamage - si) < m.poisonDamage) {
          m.dirty = true;
          m.poisonDamage = s16(m.poisonDamage - si);
          if (m.poisonDamage < 0) m.poisonDamage = 0;
        }
        break;
      case ABILITY_FEAR: {
        if (!mover) throw new Error("monster spell ability 60 needs a MonsterSpellMover (world/wander.ts monsterSpellMover)");
        if (mover.rng.roll(0, 99) < si) {
          const direction = mover.pickDirection(m);
          if (direction !== null) mover.move(m, direction);
        }
        break;
      }
    }
  }
}

/**
 * The enslave-ending loop shared by `_FAST_UPDATE_MONSTER`'s lock expiry, `_ATTACK_USER_MONSTER`'s
 * swing on the owner's own monster (27676-27730) and (48757, the monster pass finding its owner fighting
 * it): +0x120 bit 0 cleared, then each of the five spell slots is visited. A slot whose record is missing is cleared
 * with the dirty byte; one with an ability-6 entry has the termination run (once per such entry) and is cleared.
 */
export function endEnslavement(m: MonsterInstance, gd: Pick<GameData, "spells">): void {
  m.flags120 = (m.flags120 ?? 0) & ~1;
  for (let k = 0; k < (m.activeSpells?.length ?? 0); k++) {
    const s = m.activeSpells[k];
    if (!s || s.spellId === 0) continue;
    const spell = gd.spells.get(s.spellId);
    if (!spell) {
      m.dirty = true;
      m.activeSpells[k] = null;
      continue;
    }
    for (let a = 0; a < 10; a++) {
      if ((spell.abilities[a]?.id ?? 0) !== ABILITY_ENSLAVE) continue;
      performSpellTerminationMonster(m, spell, s.power);
      m.dirty = true;
      m.activeSpells[k] = null;
    }
  }
}

/**
 * The active-spell half of `_MEDIUM_UPDATE_MONSTER`, run on every monster ahead of
 * its `hp < 0` reap (world/wander.ts). Per slot (id +0x13c, power +0x146, duration +0x150) holding a spell: the
 * dirty flag (+0x135), the duration down by one, then `_PERFORM_ROUTINE_SPELL_MONSTER_UP`, and at
 * duration 0 the slot clears and `_PERFORM_SPELL_TERMINATION_MONSTE` runs. A slot whose spell record
 * is missing still counts down but never clears (both calls sit behind the record test).
 *
 * The two scans are {@link performRoutineSpellMonster} and {@link performSpellTerminationMonster}. A slot reaches a
 * monster through `_ADD_CAST_SPELL_TO_MONSTER` from `_CAST_MONSTER_TARGET` (commands/castMonsterTarget.ts: a lasting spell
 * of target 4 / 6 / 8 with a timed-add ability) and from `_CAST_NO_TARGET`'s area type 12 (commands/castNoTarget.ts
 * `castPorted`); monsterSpells.census.test.ts pins which of the scans' ids those producers can place with the shipped
 * spells. Driven over every acting id by medium_update_monster_routine.json and medium_update_monster_spells.json.
 * `mover` serves ability 60 only. SYS-spells/monster-spell-termination.
 */
export function tickMonsterSpells(gd: Pick<GameData, "spells">, monsters: Iterable<MonsterInstance>, mover?: MonsterSpellMover): void {
  for (const m of monsters) {
    if (!m.activeSpells) continue; // the bare test builders
    for (let k = 0; k < m.activeSpells.length; k++) {
      const s = m.activeSpells[k];
      if (!s || s.spellId === 0) continue;
      m.dirty = true;
      s.duration = s16(s.duration - 1);
      const spell = gd.spells.get(s.spellId);
      if (!spell) continue;
      performRoutineSpellMonster(m, spell, s.power, mover);
      if (s.duration === 0) {
        m.activeSpells[k] = null;
        performSpellTerminationMonster(m, spell, s.power);
      }
    }
  }
}
