import { CastingType, type PrimaryStats } from "../types/index.js";
import { s16, u16 } from "../util/int16.js";

export function maxHp(
  hea: number,
  level: number,
  classHpPerLevel: number,
  raceHpPerLevel: number,
  initialHpModifier: number,
  abilityHpBonus: number,
  equipmentHpBonus: number,
): number {
  return (
    Math.floor(hea / 2) +
    level * classHpPerLevel +
    level * raceHpPerLevel +
    Math.trunc(((hea - 50) * level) / 16) +
    initialHpModifier +
    abilityHpBonus +
    equipmentHpBonus
  );
}

/**
 * The `_GET_MAX_WEIGHT` BASE, player+0xb2 — written by DLL `_CALCULATE_SECONDARY_STATS`
 * `STR*48`, plus `(STR-100)*36` when STR > 100 (unsigned compare)
 * kept as an unsigned 16-bit word. Diffed against currency-secondary-maxenc.csv (STR 0..65535).
 */
export function maxEncumbrance(str: number): number {
  let enc = str * 48;
  if (str > 100) {
    enc += (str - 100) * 36;
  }
  return u16(enc);
}

/**
 * DLL `_GET_MAX_WEIGHT`: the carry capacity every consumer reads (the inventory
 * encumbrance line, the get/buy/give weight gates, `_GET_ENCUMBRANCE_PERCENT`).
 * `base` = player+0xb2 ({@link maxEncumbrance}); `ability96` = `_GET_USER_ABILITY_VALUE(0x60)`
 * (the encumbrance ability: Dwarf +20, some boots/bracers +5..+15, weakness-type spells -10..-50), an int16.
 *   ability96 == 0 -> base;  else -> (long)(base * (ability96 + 100)) / 100  (LXMUL low 32 bits,
 *   signed LDIV = truncate toward zero);  a 0 result -> 1.
 * So it is a PERCENTAGE BONUS (+20 -> x1.2), not the `base*100/ability` the old docs claimed.
 * ability <= -100 gives 1 (exactly -100) or a NEGATIVE capacity (below -100) — reproduced as-is.
 * Diffed against currency-max-weight.csv (encumbranceWeight.truthTable.test.ts).
 */
export function maxWeight(base: number, ability96: number): number {
  const b = u16(base);
  const a = s16(ability96);
  const w = a === 0 ? b : Math.trunc(Math.imul(b, a + 100) / 100);
  return w === 0 ? 1 : w;
}

/**
 * DLL `_GET_ENCUMBRANCE_PERCENT`, stored at player+0x6f5
 *   (short)( (long)lo32((u16 carried + coinWeight) * 100) / (long)maxWeight )
 * `carried` is the player+0xb4 word (zero-extended), `coins` the uint32 `_GET_COIN_WEIGHT`.
 * Diffed against currency-encumbrance-percent.csv.
 */
export function encumbrancePercent(carried: number, coins: number, maxW: number): number {
  const num = Math.imul((u16(carried) + coins) >>> 0, 100);
  const pct = Math.trunc(num / (maxW | 0));
  return s16(pct);
}

// critBase / combat rating (player[0x6fd]). DLL `_CALCULATE_SECONDARY_STATS` 4314:
//   level/10 + (INT-50)/10 + (AGI-50)/20 + (CHR-50)/30, clamped [1,75].
// The DLL uses C signed integer division (TRUNCATE toward zero), so e.g.
// (35-50)/30 → 0, not -1. Using Math.floor here biased sub-50 stats downward;
// it was latent because L1 clamps to 1, but it diverges once level/10 lifts the
// sum above the clamp (e.g. Gaunt One L10: trunc → 2, floor → 1). Feeds Martial
// Arts and combat crit chance (perception no longer uses it — F-011).
export function critBase(
  level: number,
  int: number,
  agi: number,
  chr: number,
): number {
  const raw =
    Math.trunc(level / 10) +
    Math.trunc((int - 50) / 10) +
    Math.trunc((agi - 50) / 20) +
    Math.trunc((chr - 50) / 30);
  return Math.max(1, Math.min(75, raw));
}

export function spellAccuracy(
  int: number,
  wil: number,
  abilityBonus: number,
): number {
  return Math.floor((int + wil * 3) / 4) + abilityBonus;
}

// "Spellcasting" status stat (player[0x5f9]) — the cast-success accuracy, DISTINCT
// from MagicRes/spell-accuracy (0xc0). DLL `_CALCULATE_SECONDARY_STATS` (4230-4282):
//   spellcasting = level*2 + castingTerm + spellMultiplier*5 + ability70(0x46)
// castingTerm by class castingType (class_data[0x40]):
//   1 IntPrimary      floor((INT*3 + WIL)/6)
//   2 WilPrimary      floor((WIL*3 + INT)/6)
//   3 IntWilBalanced  floor((INT + WIL)/3)
//   4 ChrPrimary      floor((CHR*3 + WIL)/6)
// Verified exact against a 10-point oracle matrix (5 classes @ Human-40 + 5 races
// of Mage). NonCaster(0)/Kai(5) carry the raw word too (term -150 / 500); STATUS prints types 1-4 only.
export function spellcasting(
  castingType: number,
  level: number,
  int: number,
  wil: number,
  chr: number,
  spellMultiplier: number,
  abilityBonus: number,
): number {
  let term: number;
  switch (castingType) {
    case 1: term = Math.floor((int * 3 + wil) / 6); break;
    case 2: term = Math.floor((wil * 3 + int) / 6); break;
    case 3: term = Math.floor((int + wil) / 3); break;
    case 4: term = Math.floor((chr * 3 + wil) / 6); break;
    case 5: term = 500; break; // Kai (the raw word; STATUS does not print it)
    default: term = -150; // NonCaster: 0xff6a, the raw word is 2 * level - 150 +...
  }
  return level * 2 + term + spellMultiplier * 5 + abilityBonus;
}

// Displayed "Perception" status stat (player[0x5ed]). DLL `_CALCULATE_SECONDARY_STATS`
// line 4108: (INT*5 + WIL*2 + CHR) >> 3 + ability 77 (0x4d). PURE stat — NO critBase,
// level, AGI, or tracking term (F-011). 0x5ed is what `_SHOW_STATUS` prints as "Perception";
// the sneak-sound and hide near-miss rolls read it too (move.ts, stealth.ts).
// The earlier 10-race fit (which added `(critBase-1)`) coincidentally matched only
// because critBase clamps to 1 at L1; and the prior `(perc+level)*2` tracking branch
// was outright wrong even at L1 (a Human Ranger showed 82 vs oracle 40). The internal
// 0x5f1 "awareness" stat (critBase + AGI/5 + level/5 + tracking*2) is a DIFFERENT
// value used for tracking/spell checks, not this display.
export function perception(
  int: number,
  wil: number,
  chr: number,
  abilityBonus: number,
): number {
  return Math.floor((int * 5 + wil * 2 + chr) / 8) + abilityBonus;
}

export function stealth(
  agi: number,
  level: number,
  chr: number,
  int: number,
  hasStealthy: boolean,
  hasLightFooted: boolean,
  abilityBonus: number,
): number {
  if (!hasStealthy && !hasLightFooted) return 0;

  let levelTerm: number;
  if (level < 16) {
    levelTerm = level * 2;
  } else {
    levelTerm = level + 15;
  }

  let value =
    Math.floor(agi / 4) +
    levelTerm +
    Math.floor(chr / 6) +
    Math.floor(int / 8) +
    20;

  if (hasStealthy && hasLightFooted) {
    value += 10;
  } else if (hasLightFooted && !hasStealthy) {
    value -= 15;
  }

  value += abilityBonus;

  return Math.max(0, value);
}

// Skill level term of `_CALCULATE_SECONDARY_STATS` (thievery, traps, picklocks, tracking): the level up to 15, then
// 15 + (level - 15) / 2 (unsigned word compare `<= 0xf` and `shr`).
function skillLevelTerm(level: number): number {
  const l = u16(level);
  return l <= 15 ? l : ((l - 15) >>> 1) + 15;
}

// `(sum + levelTerm * k) / d` as the DLL does it: the stat sum in 32 bits (adc), the level term sign-extended (cdq) and
// multiplied through LXMUL, a signed LDIV, the low word kept.
function longSkill(sum: number, levelTerm: number, k: number, d: number): number {
  return s16(Math.trunc((sum + s16(levelTerm) * k) / d));
}

// Thievery (player[0x5f3]). `_CALCULATE_SECONDARY_STATS` (disassembly; the decompile drops the LXMUL/LDIV
// arguments): (AGI + INT + CHR + levelTerm * 24) / 6, plus ability 39, floored at 0; 0 without ability 39. The old
// `sum / 6 + 4` was the level-1 case (24 / 6). Diffed: secondaryStats.truthTable.test.ts.
export function thievery(
  agi: number,
  int: number,
  chr: number,
  level: number,
  hasThievery: boolean,
  abilityThievery: number,
): number {
  if (!hasThievery) return 0;
  const v = s16(longSkill(u16(agi) + u16(int) + u16(chr), skillLevelTerm(level), 24, 6) + abilityThievery);
  return v < 0 ? 0 : v;
}

// Tracking (player[0x601]). `_CALCULATE_SECONDARY_STATS` (disassembly): (INT * 2 + WIL + CHR +
// levelTerm * 40) / 8, plus ability 38, floored at 0; 0 without ability 38. Diffed: secondaryStats.truthTable.test.ts.
export function tracking(
  int: number,
  wil: number,
  chr: number,
  level: number,
  hasTracking: boolean,
  abilityTracking: number,
): number {
  if (!hasTracking) return 0;
  const sum = u16(int * 2) + u16(wil) + u16(chr);
  const v = s16(longSkill(sum, skillLevelTerm(level), 40, 8) + abilityTracking);
  return v < 0 ? 0 : v;
}

// Traps (player[0x5fb]) and disarm traps (player[0x5fd]). `_CALCULATE_SECONDARY_STATS` : one base
// (INT + AGI + CHR * 2 + levelTerm * 28) / 7 (F-024: INT, not STR), BOTH gated by ability 40 (find traps):
// traps = base + ability 40 + ability 179, disarm = base + ability 41 (the second value of the same
// `_GET_USER_ABILITY_VALUE(0x28, .., 0x29, &v)` call), each floored at 0. Diffed: secondaryStats.truthTable.test.ts.
function trapsBase(int: number, agi: number, chr: number, level: number): number {
  return Math.trunc(u16(int + agi + chr * 2 + skillLevelTerm(level) * 28) / 7);
}

export function traps(
  int: number,
  agi: number,
  chr: number,
  level: number,
  hasTraps: boolean,
  abilityFindTraps: number,
  abilityFindTrapsValue: number,
): number {
  if (!hasTraps) return 0;
  const v = s16(trapsBase(int, agi, chr, level) + abilityFindTraps + abilityFindTrapsValue);
  return v < 0 ? 0 : v;
}

/** `hasTraps` is ability 40 (find traps), not 41: the DLL gates both words on 40. */
export function disarmTraps(
  int: number,
  agi: number,
  chr: number,
  level: number,
  hasTraps: boolean,
  abilityDisarmTraps: number,
): number {
  if (!hasTraps) return 0;
  const v = s16(trapsBase(int, agi, chr, level) + abilityDisarmTraps);
  return v < 0 ? 0 : v;
}

// Picklocks (player[0x5ff]). `_CALCULATE_SECONDARY_STATS` : ((AGI + INT + levelTerm * 10) * 2) / 7, plus
// ability 37 AND ability 180 (the second value of `_GET_USER_ABILITY_VALUE(0x25, .., 0xb4, &v)`), floored at 0; 0
// without ability 37. Diffed: secondaryStats.truthTable.test.ts.
export function picklocks(
  agi: number,
  int: number,
  level: number,
  hasPicklocks: boolean,
  abilityPicklocks: number,
  abilityPicklocksValue: number,
): number {
  if (!hasPicklocks) return 0;
  const base = Math.trunc(u16((agi + int + skillLevelTerm(level) * 10) * 2) / 7);
  const v = s16(base + abilityPicklocks + abilityPicklocksValue);
  return v < 0 ? 0 : v;
}

export function maxSpellPoints(
  castingType: CastingType,
  level: number,
  classSpellMultiplier: number,
  abilitySpBonus: number,
  equipmentSpBonus: number,
): number {
  if (castingType === CastingType.NonCaster) return 0;
  if (castingType === CastingType.Kai) return level - 1;

  return (
    abilitySpBonus +
    (classSpellMultiplier * level + 3) * 2 +
    equipmentSpBonus
  );
}

export function spRegenRate(
  castingType: CastingType,
  level: number,
  stats: PrimaryStats,
  classSpellMultiplier: number,
  abilityRegenBonus: number,
): number {
  if (castingType === CastingType.NonCaster) return 0;
  if (castingType === CastingType.Kai) return 500;

  let statBlend: number;
  switch (castingType) {
    case CastingType.IntPrimary:
      statBlend = Math.floor((stats.int * 3 + stats.wil) / 6);
      break;
    case CastingType.WilPrimary:
      statBlend = Math.floor((stats.wil * 3 + stats.int) / 6);
      break;
    case CastingType.IntWilBalanced:
      statBlend = Math.floor((stats.int + stats.wil) / 3);
      break;
    case CastingType.ChrPrimary:
      statBlend = Math.floor((stats.chr * 3 + stats.wil) / 6);
      break;
    default:
      statBlend = 0;
  }

  return level * 2 + statBlend + classSpellMultiplier * 5 + abilityRegenBonus;
}

/**
 * Natural-armour (ability 10) divisor — DLL `_GET_ARMOUR_RATING`
 * identical in `_MOVE_PLAYER_TO_FIGHTER`. Keyed on the worn ARMOUR TYPE
 * (item+0x396 = `armourType`) of every counted (type-0) worn item, NOT on the worn slot:
 * any type 9 -> /4, else any type 7 or 8 -> /3, else any type 3..6 -> /2, else /1.
 * Types 0/1/2 (and >9) never scale. Priority is heaviest-first. Truth table:
 * `armour_rating_scaling.json` (armourRating.truthTable.test.ts).
 */
export function naturalArmorScale(
  hasType3to6: boolean,
  hasType7or8: boolean,
  hasType9: boolean,
): number {
  if (hasType9) return 4;
  if (hasType7or8) return 3;
  if (hasType3to6) return 2;
  return 1;
}

/**
 * The regen-modifier scaling shared by the slow HP/SP ticks and the fast resting-HP tick
 * (asm `_SLOW_UPDATE_CHARACTER`, `_FAST_UPDATE_CHARACTER`)
 * `if (mod) regen = (int)((mod+100)*regen) / 100` — a 16x16 `imul` whose HIGH word is
 * discarded (`cwd` re-sign-extends AX before the `idiv`), then a truncating divide. No clamp
 * after it: a negative modifier can make the tick 0 or negative. The 16-bit wrap only bites
 * for |(mod+100)*regen| > 32767 (driver truth table regen-slow-tick.csv, hpMod 400 rows).
 */
export function applyRegenModifier(regen: number, modifier: number): number {
  if (modifier === 0) return regen;
  return Math.trunc(s16((modifier + 100) * regen) / 100);
}

/**
 * DLL `_SLOW_UPDATE_CHARACTER`: max(1, ((level+20)*health) / 750) — the long
 * quotient's low word compared signed `<= 1` -> 1. Regen modifier = accumulated HPRegen
 * (id 123, player[0x7ba]) via {@link applyRegenModifier}. Byte-exact vs the dll-driver
 * truth table `regen-slow-tick.csv` (SYS-regen/rate-table).
 */
export function hpRegen(
  level: number,
  health: number,
  regenModifier: number,
): number {
  const base = s16(Math.floor(((level + 20) * health) / 750));
  return applyRegenModifier(base <= 1 ? 1 : base, regenModifier);
}

/**
 * DLL `_FAST_UPDATE_CHARACTER` resting tick: the slow-tick base x3 (16-bit
 * `imul`), THEN the HPRegen (0x7ba) modifier on the tripled value.
 */
export function restHpRegen(level: number, health: number, regenModifier: number): number {
  return applyRegenModifier(s16(hpRegen(level, health, 0) * 3), regenModifier);
}

/**
 * DLL `_SLOW_UPDATE_CHARACTER`: ((level+20)*baseStat*(magicLevel+2)) / 1650 as a
 * signed long divide, low word kept — **no min-1 clamp** (a low stat/level caster regens 0;
 * the old engine clamped to 1). Kai (type 5) = fixed 1; non-caster (type 0) = stat 0 -> 0.
 * Modifier = accumulated ManaRgn (id 145, player[0x7bc]), applied AFTER the Kai override
 * (so it scales Kai's 1 too); the caller floors SP at 0. The FAST meditate tick uses the
 * same base with NO modifier (pass 0; never reads 0x7bc).
 */
export function spRegen(
  castingType: CastingType,
  level: number,
  baseStat: number,
  magicLevel: number,
  regenModifier: number,
): number {
  if (castingType === CastingType.NonCaster) return 0;

  const regen = castingType === CastingType.Kai
    ? 1
    : s16(Math.trunc(((level + 20) * baseStat * (magicLevel + 2)) / 1650));
  return applyRegenModifier(regen, regenModifier);
}

export function effectiveNaturalArmor(
  naturalArmor: number,
  divisor: number,
): number {
  return Math.trunc(naturalArmor / divisor) * 10;
}

/**
 * `_CALCULATE_SECONDARY_STATS(usr, 2)`, the words `_CAST_USER_TARGET` callers read back and the words
 * `calculateSecondaryStats` (player/stats.ts) takes from it. `_UPDATE_DYNAMIC_STATS` first (the flag words), then, with the live stats `int wil chr`, the
 * NATURAL `natHea`, the class/race records and the live ability totals `ab`:
 *   maxMana (+0x5f5): casting type 1-4 `ab69 + (mult * level + 3) * 2` (a negative result is 0), 5 `level - 1`, else 0;
 *   spellcasting (+0x5f9): `level * 2 + term + mult * 5 + ab70` with term (types 1-4) `(3a + b) / 6`, `(INT + WIL) / 3` for 3,
 *     500 for kai and -150 for everything else (so a non-caster's raw word is `2 * level - 150`, not the displayed 0);
 *   +0xc2: `(INT + 3 * WIL) >> 2` plus ability 36;
 *   maxHp (+0xae): `natHea / 2 + level * (class + race hp per level) + (natHea - 50) * level / 16 + hpMod + ab88`, all 16-bit
 *     (hpMod = the creation roll byte +0x70d; the +0x463 word is never written, F-103).
 * Diffed: player/secondaryStats.truthTable.test.ts.
 * HP and mana are NOT reset (mode 2).
 */
export function recalcNamedWords(a: {
  level: number;
  classHpPerLevel: number;
  raceHpPerLevel: number;
  castingType: number;
  spellMultiplier: number;
  int: number;
  wil: number;
  chr: number;
  natHea: number;
  /** +0x70d, the initial HP modifier byte (0 in the `_CAST_USER_TARGET` rig's tiles). */
  hpMod?: number;
  ab: ReadonlyMap<number, number>;
}): { maxHp: number; maxMana: number; spellcasting: number; spellAccuracy: number } {
  const v = (id: number): number => s16(a.ab.get(id) ?? 0);
  const L = a.level;
  let maxMana = 0;
  let term = u16(-150);
  switch (a.castingType) {
    case 1:
    case 2:
    case 3:
    case 4:
      maxMana = s16(v(69) + s16(s16(a.spellMultiplier * L) + 3) * 2);
      term =
        a.castingType === 1 ? Math.trunc(u16(a.int * 3 + a.wil) / 6)
        : a.castingType === 2 ? Math.trunc(u16(a.wil * 3 + a.int) / 6)
        : a.castingType === 3 ? Math.trunc(u16(a.int + a.wil) / 3)
        : Math.trunc(u16(a.chr * 3 + a.wil) / 6);
      break;
    case 5:
      maxMana = s16(L - 1);
      term = 500;
      break;
  }
  if (maxMana < 0) maxMana = 0;
  const spellcasting = s16(L * 2 + term + a.spellMultiplier * 5 + v(70));
  const spellAccuracy = u16(u16(a.int + a.wil * 3) >> 2) + v(36);
  const nh = s16(a.natHea);
  const maxHp = s16(
    Math.trunc(nh / 2) + L * a.classHpPerLevel + L * a.raceHpPerLevel + Math.trunc(s16((nh - 0x32) * L) / 16) + ((a.hpMod ?? 0) & 0xff) + v(88),
  );
  return { maxHp, maxMana, spellcasting, spellAccuracy: u16(spellAccuracy) };
}
