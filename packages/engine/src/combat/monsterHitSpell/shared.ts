/** The tables and small rolls both the single-target and the area cast use: ability and dispatch ids, the resist and magnitude rolls, the half cost and the monster-side effect slot. Moved whole from combat/monsterHitSpell.ts (SYS-platform-beta/file-splits); that file's header holds the sources. */
import type { Player } from "../../types/player.js";
import type { GameData, SpellTemplate } from "../../types/templates.js";
import type { Rng } from "../../util/rng.js";
import { MAX_MONSTER_SPELLS } from "../../types/common.js";
import { getAbility, hasAbility } from "../../player/abilities.js";
import { userAbilityMap } from "../../player/stats.js";
import { genrnd } from "../resolve.js";
import { itemSpellImmune } from "../../commands/castUserTargetHooks.js";
import { s16, u16 } from "../../util/int16.js";
import type { SlotTerms, SpellCaster } from "./types.js";

export const ABILITY_MAGIC_IMMUNITY = 0x8b; // 139 — player's spell-level immunity threshold
export const ABILITY_RESIST_GATE = 0x33; // 51 — typeOfResists 1 rolls / ability 17's resist cap 75
export const ABILITY_POISON_IMMUNITY = 0x15; // 21 — skips handler 19
export const ABILITY_POISON = 19; // the self cast adds its value to the monster's poison
export const ABILITY_SUMMON = 12; // Summon Creature

/** spell typeOfAttack (+0xcc) -> the player resistance ability that scales the magnitude (cs:61f7). */
const RESIST_BY_ATTACK_TYPE: ReadonlyMap<number, number> = new Map([
  [0, 3], [1, 5], [2, 0x41], [3, 0x42], [5, 0x93], [6, 0x15],
]);

/** 1038:617B dispatch-table ids whose handler is `j++`. */
export const NOOP_DISPATCH_IDS: ReadonlySet<number> = new Set([0, 6, 52]);
/** The other 28 table ids. Those with a modelled handler are listed in `handlerSupported`. */
export const HANDLER_DISPATCH_IDS: ReadonlySet<number> = new Set([
  1, 8, 11, 12, 15, 16, 17, 18, 19, 20, 23, 26, 44, 45, 46, 47, 48, 49, 73, 81, 84, 88, 95, 140, 141, 143,
  148, 150,
]);

/** (`_MONSTER_CAST_AREA`) ids whose handler is `j++`; 122/153 also run the dispel pre-pass. */
export const AREA_NOOP_IDS: ReadonlySet<number> = new Set([
  0, 6, 15, 16, 23, 26, 44, 45, 46, 47, 48, 49, 52, 73, 80, 81, 84, 86, 97, 98, 101, 108, 109, 110, 111, 112, 113,
  114, 115, 120, 148,
]);
/** Targets whose ability-1 handler is the per-occupant timed add when duration != 0. */
export const AREA_ROOM_ADD_TARGETS: ReadonlySet<number> = new Set([3, 5, 9, 10, 11, 12, 13]);
/** Targets whose magnitude is NOT split across the targets (switch). */
export const AREA_UNSPLIT_TARGETS: ReadonlySet<number> = new Set([11, 12, 13]);

export const isAreaTarget = (target: number): boolean => ![0, 2, 6, 8].includes(target);

/** 's ids with a handler (the rest of the table is `j++`; an id outside it takes the default by target). */
export const AREA_TABLE_IDS: ReadonlySet<number> = new Set([...AREA_NOOP_IDS, 1, 8, 11, 12, 17, 18, 19, 20, 122, 143, 150, 153]);

/** `energy -= max(cost / 2, 1)` when the cost is not 0 (a resisted or missed cast). */
export function payHalf(t: SlotTerms | undefined): void {
  if (!t || t.cost === 0) return;
  t.caster.energy -= Math.max(Math.trunc(t.cost / 2), 1);
}

/** Ability 17's resisted damage. */
export function resistedDamage(power: number, m: number, hasGate: boolean): number {
  let r: number;
  if (hasGate) r = Math.min(m >> 1, 75);
  else {
    const t = u16(m - 50);
    r = t === 0 ? 0 : Math.min(t >> 1, 50);
  }
  if (r !== 0) return power - Math.trunc((power * r) / 100);
  return hasGate ? power : power + Math.trunc((power * (50 - m)) / 100);
}


/**
 * `add_spell_effect_to_monster`: the first slot already holding the spell is renewed, else the first free one
 * all five taken = not stored (-1). Returns the slot.
 */
export function addSpellEffectToMonster(caster: SpellCaster, spellId: number, duration: number, value: number): number {
  const slots = caster.activeSpells;
  if (!slots) return -1;
  let at = slots.findIndex((x) => x?.spellId === spellId);
  if (at < 0) at = Array.from({ length: MAX_MONSTER_SPELLS }, (_, i) => i).find((i) => !slots[i]) ?? -1;
  if (at >= 0) {
    slots[at] = { spellId, power: value, duration };
    if (caster.dirty !== undefined) caster.dirty = true;
  }
  return at;
}

export function abilitiesOf(gameData: GameData, player: Player): Map<number, number> {
  const race = gameData.races.get(player.raceId);
  const cls = gameData.classes.get(player.classId);
  return race && cls ? userAbilityMap(player, race, cls, gameData, true) : new Map<number, number>(); // F-265: negations applied
}

/** The GENRDN(1,100) save (@0008:4A8C / in): typeOfResists 2, or 1 with ability 0x33. */
export function resistRoll(spell: SpellTemplate, player: Player, ab: Map<number, number>, rng: Rng): boolean {
  if (spell.typeOfResists !== 2 && !(spell.typeOfResists === 1 && hasAbility(ab, ABILITY_RESIST_GATE))) return false;
  return genrnd(rng, 1, 100) <= Math.min(player.spellAccuracy >> 1, 0x61);
}

/**
 * The area paths' resist block R (`_MONSTER_CAST_AREA` handlers, `_MONSTER_ADD_DURATION_SPELL_TO_ROOM`): the product
 * (100 - res) * d0 is a WORD before the divide, so a magnitude above 327 wraps (driven: hellstorm 1247 at cast level
 * 50 rolls 554 -> -101, and ability 17 then heals the victim 51). `_MONSTER_CAST`'s own magnitude is a long
 * (`_LXMUL_`) and does not wrap.
 */
export function areaResist(spell: SpellTemplate, ab: Map<number, number>, d0: number): number {
  // 2d1b: no block at all for spellType > 2 or a typeOfAttack with no resist ability (4, > 6)
  const resistId = spell.spellType <= 2 ? RESIST_BY_ATTACK_TYPE.get(spell.typeOfAttack) : undefined;
  if (resistId === undefined) return d0;
  const w = s16((100 - getAbility(ab, resistId)) * d0); // imul + cwd: the high word is dropped
  return Math.trunc(w / 100);
}

/** r = min + GENRDN(0, (max - min) + 1), min clamped to max; both raised by the cast level (`SlotTerms`). */
export function magnitudeRoll(spell: SpellTemplate, rng: Rng, level = 0): number {
  const hi = spell.max + (spell.lvlsMaxIncr ? Math.trunc((level * spell.maxIncrease) / spell.lvlsMaxIncr) : 0);
  const min = spell.min + (spell.lvlsMinIncr ? Math.trunc((level * spell.minIncrease) / spell.lvlsMinIncr) : 0);
  const lo = Math.min(min, hi);
  return lo + genrnd(rng, 0, hi - lo + 1);
}

/** duration + (level / +0xf4) * +0xf3 (integer divide first), only when +0xf4 is not 0. */
export function scaledDuration(spell: SpellTemplate, level: number): number {
  return spell.duration + (spell.lvlsDurIncr ? Math.trunc(level / spell.lvlsDurIncr) * spell.durIncrease : 0);
}

/** `user_item_resists_spell`: a worn item (the 20 slots; +0x617, the weapon, is not one) negates the spell. */
export function wornItemNegates(gameData: GameData, player: Player, spellId: number): boolean {
  return itemSpellImmune(player.equipment.map((it) => (it ? (gameData.items.get(it.templateId) ?? null) : null)), spellId);
}

/** The player's resistance ability by typeOfAttack when spellType <= 2, else 0. */
export function resistance(spell: SpellTemplate, ab: Map<number, number>): number {
  const resistId = spell.spellType <= 2 ? RESIST_BY_ATTACK_TYPE.get(spell.typeOfAttack) : undefined;
  return resistId !== undefined ? getAbility(ab, resistId) : 0;
}
