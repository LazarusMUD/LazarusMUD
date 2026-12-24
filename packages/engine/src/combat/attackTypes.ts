/**
 * AttackType strategy table (P5.3) — the per-type combat properties that used to
 * live in scattered `switch (attackType)` statements (formulas.ts
 * `attackTypeModifier` / `baseSpeedForAttackType` / `martialArtsDamage`, fighter.ts
 * `isMartialAttackType` / `isCommandedAttackType`). One row per AttackType keeps
 * the data in a single place, so a new melee style is a table row rather than an
 * edit to three switches. Values are transcribed verbatim; the DLL citations stay
 * on the consuming functions in formulas.ts. Behaviour is unchanged.
 */
import { AttackType } from "../types/common.js";

export interface AttackTypeStrategy {
  /** Damage multiplier percent: damage * (modifier + 100) / 100 (0 = unchanged). */
  readonly damageModifier: number;
  /**
   * Hit-window accuracy adjustment `_CALCULATE_ATTACK` adds to the attacker's accuracy word
   * (1d9a: bash -15 = 0xfff1, smash -25 = 0xffe7; type 8 -75 has no engine type), on top
   * of the defender's word 0x118. 0 for every other type. F-108 (a) / SYS-backstab/bash-smash-multiplier.
   */
  readonly accuracyAdjust: number;
  /** Unarmed base speed — normal vs. power mode (baseSpeedForAttackType). */
  readonly baseSpeed: { readonly normal: number; readonly power: number };
  /** A martial-arts style (punch/kick/jumpkick). */
  readonly martial: boolean;
  /** A player-commanded style (martial + backstab/bash/smash) vs. plain Normal. */
  readonly commanded: boolean;
  /**
   * Martial base damage [min,max] BEFORE the shared STR bonus (martialArtsDamage);
   * undefined for non-martial types (which fall back to [1,2]). `lvl` is already
   * capped at 20 by the caller; `val` is the class ability value.
   */
  readonly martialBaseDamage?: (lvl: number, val: number) => { min: number; max: number };
}

// Non-martial default unarmed base speed (backstab/normal/bash/smash).
const DEFAULT_SPEED = { normal: 1200, power: 1800 } as const;

export const ATTACK_TYPE_STRATEGY: Record<AttackType, AttackTypeStrategy> = {
  [AttackType.Punch]: {
    damageModifier: 0,
    accuracyAdjust: 0,
    baseSpeed: { normal: 1150, power: 1750 },
    martial: true,
    commanded: true,
    martialBaseDamage: (lvl, val) => ({
      min: Math.floor((lvl * val) / 8) + 2,
      max: Math.floor(((lvl + 3) * val) / 4) + 6,
    }),
  },
  [AttackType.Kick]: {
    damageModifier: 33,
    accuracyAdjust: 0,
    baseSpeed: { normal: 1400, power: 2000 },
    martial: true,
    commanded: true,
    martialBaseDamage: (lvl, val) => ({
      min: Math.floor((lvl * val) / 8) + 2,
      max: Math.floor((lvl * val) / 6) + 7,
    }),
  },
  [AttackType.Jumpkick]: {
    damageModifier: 66,
    accuracyAdjust: 0,
    baseSpeed: { normal: 1900, power: 2650 },
    martial: true,
    commanded: true,
    martialBaseDamage: (lvl, val) => ({
      min: Math.floor((lvl * val) / 8) + 2,
      max: Math.floor((lvl * val) / 6) + 8,
    }),
  },
  [AttackType.Backstab]: {
    damageModifier: 0,
    accuracyAdjust: 0,
    baseSpeed: DEFAULT_SPEED,
    martial: false,
    commanded: true,
  },
  [AttackType.Normal]: {
    damageModifier: 0,
    accuracyAdjust: 0,
    baseSpeed: DEFAULT_SPEED,
    martial: false,
    commanded: false,
  },
  [AttackType.Bash]: {
    damageModifier: 10,
    accuracyAdjust: -15,
    baseSpeed: DEFAULT_SPEED,
    martial: false,
    commanded: true,
  },
  [AttackType.Smash]: {
    damageModifier: 20,
    accuracyAdjust: -25,
    baseSpeed: DEFAULT_SPEED,
    martial: false,
    commanded: true,
  },
};

/** Strategy row for a type, falling back to Normal for any out-of-range value. */
export function attackTypeStrategy(attackType: AttackType): AttackTypeStrategy {
  return ATTACK_TYPE_STRATEGY[attackType] ?? ATTACK_TYPE_STRATEGY[AttackType.Normal];
}
