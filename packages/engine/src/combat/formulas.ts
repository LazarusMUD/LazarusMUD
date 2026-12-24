import {
  type AttackResult,
  AttackType,
  MAX_ENERGY,
  MAX_SWINGS,
} from "../types/index.js";
import { attackTypeStrategy } from "./attackTypes.js";
import { s16 } from "../util/int16.js";

/**
 * Hit% via the DLL's TWO-STEP integer form (F-039), clamped to [10, 99]:
 *   accTemp = floor(accuracy² / 140)
 *   if accTemp < 1  -> 10  (min hit)
 *   miss%   = floor(AC² / accTemp);  hit% = 100 - miss%
 *
 * F-039 (oracle-confirmed via a DB-armed dummy attacking a known-AC Kang warrior):
 * the engine previously used the single expression `floor(AC²·140/accuracy²)`, which
 * is SMOOTH at low accuracy and over-predicted hits there. The real DLL floors the
 * intermediate `accTemp = accuracy²\140` FIRST; when accuracy² < 140 (accuracy <= 11)
 * accTemp = 0 and the divide collapses the hit to the ~10% minimum. Measured (AC 5):
 * accuracy 8/10/12/14/80 -> 9%/9%/75%/80%/99% (the engine's old form gave 46/65/76/83/99).
 * 75% = 100 - floor(5²/floor(12²/140)) = 100 - 25 (accTemp=1) — an exact match, and the
 * two-step form agrees with the old single-expression form at HIGH accuracy, so the
 * F-029/F-037 validations still hold.
 *
 * F-078 (2026-07-24): there is NO zero-/negative-AC special case. The engine used to
 * short-circuit `defenderAC <= 0 -> 99` on the strength of MMUD-Explorer's
 * `CalculateAttackDefense` ("nAC + nDefense <= 0 -> 100") — a SECONDARY source, never
 * oracle-proven, and the one unproven branch F-076 left standing. `_CALCULATE_ATTACK`
 *  has exactly three arms — the neg-defense override
 * (field 0x14 < 0), the type-4 `acc - defAcc` arm, and this two-step arm — then the
 * shared [10,99] clamp. No AC test appears anywhere in it. The branch was also a NO-OP
 * over the whole reachable domain: at AC 0 the general form gives 100 - floor(0/accTemp)
 * = 100 -> clamped to 99, the identical answer (exhaustively verified in
 * formulas.test.ts), and AC < 0 is UNREACHABLE in vanilla data (no item has acValue < 0,
 * no monster template has ac < 0, and every AC contributor — worn acValue, natural-armor
 * and ability 2 — is non-negative). Dropping it removes an invented rule at zero
 * behavioural cost; should a negative AC ever become reachable, the engine now follows
 * the DLL's arithmetic (AC² is positive, so a negative AC defends like its magnitude)
 * instead of an auto-hit that no source supports.
 */
export function hitChance(
  attackerAccuracy: number,
  defenderAC: number,
): number {
  // `_CALCULATE_ATTACK` squares the (LONG) accuracy sum with a signed LXMUL, so a
  // NEGATIVE total (bash -15 / smash -25 on a low-accuracy attacker) defends like its magnitude:
  // accTemp = acc*acc/14/10 is >= 0 either way. Only acc == 0 (or |acc| <= 11) hits the accTemp 0
  // floor below. F-108 (a), driven (bash/smash low-accuracy runs).
  const accTemp = Math.floor((attackerAccuracy * attackerAccuracy) / 140);
  // F-076: the low-accuracy floor (DLL 26156: accTemp==0 -> hi=5 -> clamp 10) is checked
  // FIRST — it is the DLL's `if (accTemp == 0)` arm, taken before the divide. Oracle-pinned
  // by the F-072 rat (accuracy 10 -> accTemp 0) hitting an UNARMORED (armor class 0) player
  // on rolls < 10 (== 10, not 99). Previously masked because the player defender fed
  // `dodge` (>0) to this arg; F-076 feeds armor class.
  if (accTemp < 1) return 10; // accuracy² < 140 (accuracy <= 11) -> min hit

  const missPercent = Math.floor((defenderAC * defenderAC) / accTemp);
  const hit = 100 - missPercent;

  return Math.max(10, Math.min(99, hit));
}

/**
 * Type 4 (backstab) hit window (F-115, `_CALCULATE_ATTACK` :26139-26178, `type==4` branch):
 * `clamp(attackerBackstabStat - defenderResist, 10, 99)`. The DLL builds both operands in
 * `_MOVE_*_TO_FIGHTER` (attacker :25558-25575, defender :25984-25989) and threads them here
 * as a single subtraction — the args below are those precomputed stats, NOT the ordinary
 * accuracy/AC pair. Same clamp shape either way; the caller decides which operands feed it.
 */
export function hitChanceType4(
  attackerBackstabStat: number,
  defenderResist: number,
): number {
  const hit = attackerBackstabStat - defenderResist;
  return Math.max(10, Math.min(99, hit));
}

/**
 * Diminishing returns above 40%: effective = (raw - 40) / 3 + 40.
 * Input is raw crit%, returns effective crit%.
 */
export function effectiveCritChance(rawCrit: number): number {
  if (rawCrit <= 0) return 0;
  if (rawCrit <= 40) return rawCrit;
  return Math.floor((rawCrit - 40) / 3) + 40;
}

/**
 * Quick & Deadly crit bonus (F-032) — MMUD-Explorer `CalcQuickAndDeadlyBonus`
 * (classic 1.11p, bGreaterMUD False). A fast, lightly-loaded attacker
 * gains extra crit chance; it is added to the base Crits ability before the
 * diminishing-returns cap. Energy is the per-swing energy (`energyPerSwing`).
 *
 *   if (EU >= 200) or (encum% > 66): 0
 *   bonus = (200 - EU) + (AGI - 50)/10   (truncated), capped at 20
 *   if (encum% >= 33): bonus /= 2
 *
 * For a base-stat L10 Mystic punch EU≈382 (>=200) → 0, so the validated unarmed
 * crit rate is the pure Crits ability (10). The bonus only fires for genuinely
 * fast attacks (low per-swing energy). The DLL does NOT clamp a negative result.
 */
export function quickAndDeadlyBonus(
  agi: number,
  energyUsed: number,
  encumPercent: number,
): number {
  if (energyUsed >= 200 || encumPercent > 66) return 0;
  let bonus = 200 - energyUsed + Math.trunc((agi - 50) / 10);
  if (bonus > 20) bonus = 20;
  if (encumPercent >= 33) bonus = Math.trunc(bonus / 2);
  return bonus;
}

/**
 * Dodge% = (dodge * 10) / (accuracy >> 3), capped at 95 (classic).
 * F-036: the DLL (MMUD-Explorer CalcDodgeVSAccuracy 2436-2439) integer-divides the
 * attacker accuracy by 8 FIRST, then does dodge*10/that — NOT dodge*80/accuracy. The
 * two agree when accuracy is a multiple of 8 but differ by the floor otherwise.
 * Backstab (type 4) reduces to 1/5th. Attacker accuracy < 9 means no dodge possible.
 */
export function dodgeChance(
  defenderDodge: number,
  attackerAccuracy: number,
  attackType: AttackType = AttackType.Normal,
): number {
  if (defenderDodge <= 0) return 0;
  if (attackerAccuracy < 9) return 0;

  const accDiv = Math.max(1, Math.floor(attackerAccuracy / 8));
  let effective = Math.floor((defenderDodge * 10) / accDiv);
  if (effective > 95) effective = 95;

  if (attackType === AttackType.Backstab) {
    effective = Math.floor(effective / 5);
  }

  return effective;
}

/**
 * Dealt damage from the rolled damage — `_CALCULATE_ATTACK` (~26182-26225)
 *
 *    = GENRDN(0,(w9-w8)+1) + w8 - defender.word3/10 (int words, C trunc)
 *   if (== 6) *= 3; BASH
 *   else if (== 7) *= 5; SMASH
 *   ... dodge GENRDN (damage zeroed on a dodge) ...
 *   if (< 1) -> 0 (outcome "hit for <1")
 *
 * F-108 part (a) / SYS-backstab/bash-smash-multiplier: the x3/x5 is applied to the
 * DR-REDUCED roll (so `(roll - dr/10) * k`, not `roll*k - dr/10`), BEFORE the `<1 -> 0`
 * clamp, in 16-bit int arithmetic (is a word: a x5 overflow wraps). This is
 * separate from the +10%/+20% bound modifier (`applyAttackTypeMultiplier`, applied to the
 * fighter words [8]/[9] before the roll). Driven evidence: the bs6-/bs7- driven artifacts,
 * `backstab.drivenTrace.test.ts`. The dodge GENRDN sits between the multiplier and the clamp
 * but its draw/outcome never reads the damage, so the engine applies the clamp after the dodge
 * decision with the same result (a dodge yields 0 regardless).
 */
export function calculateDamage(
  _minDamage: number,
  _maxDamage: number,
  armorRating: number,
  roll: number,
  attackType: AttackType = AttackType.Normal,
): number {
  let reduced = roll - Math.trunc(armorRating / 10);
  if (attackType === AttackType.Bash) reduced = s16(reduced * 3);
  else if (attackType === AttackType.Smash) reduced = s16(reduced * 5);
  return reduced < 1 ? 0 : reduced;
}

/**
 * Critical hit damage: min becomes max*2, max becomes max*4.
 * Roll is within [max*2, max*4].
 */
export function criticalDamageRange(maxDamage: number): {
  min: number;
  max: number;
} {
  return { min: maxDamage * 2, max: maxDamage * 4 };
}

/**
 * Attack type damage multiplier: damage * (modifier + 100) / 100.
 * Returns 0 for types with no multiplier (1, 4, 5).
 */
export function attackTypeModifier(attackType: AttackType): number {
  return attackTypeStrategy(attackType).damageModifier;
}

export function applyAttackTypeMultiplier(
  damage: number,
  attackType: AttackType,
): number {
  const mod = attackTypeModifier(attackType);
  if (mod === 0) return damage;
  // `_CALCULATE_ATTACK` :26114-26136: LXMUL then signed LDIV — C truncation, not floor.
  return Math.trunc((damage * (mod + 100)) / 100);
}

/**
 * energy_per_swing = 6000 * base_speed / ((class_combat * level + 45) * (AGI + 150))
 * Sentinel: returns 50 if any divisor term is zero.
 *
 * STR PENALTY (F-050, oracle-confirmed 2026-06-24): when the wielder's STR is below the
 * weapon's required STR, the cost is multiplied by `((reqStr - str) * 3 + 200) / 200`
 * (applied AFTER the speed term, BEFORE encumbrance — DLL `_COMPUTE_ENERGY_USED` +
 * MMUD-Explorer `CalcEnergyUsed`). Only fires for `0 < str < reqStr`. Verified live: an
 * L1 Human Warrior (STR 40) swinging a katana (ReqStr 60) vs the practice dummy dropped
 * from a no-penalty ~1.52 sw/round to a measured 1.13 (effective ×1.34 cost vs the
 * formula's ×1.30); the game also greets the under-strength wield with the heavy-weapon
 * line.
 *
 * ENCUMBRANCE (oracle-confirmed 2026-06-21, timing-and-ticks.md): the cost is then
 * multiplied by `(floor(encumPct/2) + 75) / 100` — ALWAYS applied (0.75× at 0% encum
 * up to 1.25× at 100%). Lighter load → cheaper swings → more swings/round. Verified by
 * a padded-vest sweep: L1 Warrior, dagger Speed 900, AGI 20 → 5.5% encum = 2.06 sw/round,
 * 43% encum = 1.67, both matching this factor to <0.5%. (The base `classCombat*level+45`
 * is correct — the MMUD-Explorer `+2` is a GreaterMUD variant and does NOT apply to 1.11p.)
 */
export function energyPerSwing(
  baseSpeed: number,
  classCombat: number,
  level: number,
  agi: number,
  encumPct: number = 0,
  itemUses: number = 0,
  str: number = 0,
  reqStr: number = 0,
): number {
  const temp1 = classCombat * level + 45;
  const temp2 = agi + 150;

  if (temp1 === 0 || temp2 === 0) return 50;

  const product = 1500 * temp1 * temp2;
  const quotient = Math.floor(product / 9000);

  if (quotient === 0) return 50;

  let base = Math.floor((1000 * baseSpeed) / quotient) + itemUses;
  // F-050: under-strength wielding penalty (before encumbrance).
  if (str > 0 && str < reqStr) {
    base = Math.floor(((reqStr - str) * 3 + 200) * base / 200);
  }
  return Math.floor((base * (Math.floor(encumPct / 2) + 75)) / 100);
}

/**
 * swings = min(MAX_SWINGS, floor(max_energy / energy_cost))
 */
export function swingsPerRound(energyCost: number): number {
  if (energyCost <= 0) return 1;
  return Math.min(MAX_SWINGS, Math.floor(MAX_ENERGY / energyCost));
}

/**
 * Negative defense check: if defender has negative defense,
 * random(0,100) > (defense + 100) means nearly guaranteed hit (99%).
 */
export function negativeDefenseOverride(
  defenderDefense: number,
  roll: number,
): boolean {
  if (defenderDefense >= 0) return false;
  return roll > defenderDefense + 100;
}

/**
 * Base speed values for unarmed attack types.
 */
export function baseSpeedForAttackType(
  attackType: AttackType,
  powerMode: boolean,
): number {
  const { baseSpeed } = attackTypeStrategy(attackType);
  return powerMode ? baseSpeed.power : baseSpeed.normal;
}

export function weaponBaseSpeed(
  weaponSpeed: number,
  powerMode: boolean,
): number {
  if (powerMode) return Math.floor((weaponSpeed * 3) / 2);
  return weaponSpeed;
}

/**
 * DLL: _MOVE_PLAYER_TO_FIGHTER (lines 25236-25358)
 * Each unarmed attack type has its own base damage formula using the
 * class ability value (ability 29/30/35). Level caps at 20.
 */
export function martialArtsDamage(
  attackType: AttackType,
  level: number,
  abilityValue: number,
  str: number,
): { min: number; max: number } {
  const val = abilityValue;
  const lvl = Math.min(level, 20);

  const base = attackTypeStrategy(attackType).martialBaseDamage;
  if (!base) return { min: 1, max: 2 };
  let { min, max } = base(lvl, val);

  // STR bonus — DLL: (STR-50)/10 to max, ((STR-100)/10)*2 to min (only if positive)
  max += Math.floor((str - 50) / 10);
  const strMinBonus = Math.floor((str - 100) / 10) * 2;
  if (strMinBonus > 0) min += strMinBonus;

  if (max < min) min = max;
  if (min < 0) min = 0;
  if (max < 0) max = 0;

  return { min, max };
}
