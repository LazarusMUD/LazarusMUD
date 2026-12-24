/**
 * Experience per level. The (multiplier, divisor) step for levels 3-26 is the world's `xp_modifiers` fact table
 * (originals/factTables.ts, O75: from the operator's DLL, data, or the world's own); MMUD-Explorer's
 * GetExpModifiers_STOCK (mudinfo.net p=7703) agrees with the DLL's.
 *
 * Levels 1-2 are special-cased (level 1 = 0 XP, level 2 = expTable * 10).
 * Levels 3-26 use the table. Levels 27+ use the tier rates in xpModifierForLevel.
 *
 * ORACLE-CONFIRMED (F-055, 2026-06-29): the tier rates 115/109/108 at <=55/<=58/else
 * are CORRECT — read directly from the running game's `experience` at 28 injected levels
 * (a brief Ghidra read had suggested 110/105, which the oracle refuted). The high-level
 * rounding (xpNeededForLevel) is also oracle-byte-exact at those 28 points (L28..L63).
 */
import { sysopOptions } from "../data/sysopOptions.js";
import { defaultRng, type Rng } from "../util/rng.js";
import { factTable } from "../originals/factTables.js";
import { xpLexKey, type XpPair } from "./xpPair.js";

/**
 * `calc_exp_needed(level, exp_mod)` (`_CALC_EXP_NEEDED`): the OLD single-number experience for `level + 1`, in unsigned 32-bit
 * arithmetic with its two overflow fallbacks (drop two digits, grow, put them back). `exp_mod` is the race + class experience percentages; step
 * 0 is the identity, steps 1..24 the xp_modifiers table (levels 3..26), step 25 on 115/100, above 52 110/100, above 60 105/100 (a different curve from
 * the 1.11 `xpNeededSplit`'s past level 27). Still read by the `%X` code of the custom statline (substitute_string) and `help_text`. The result is a
 * C `long`: the sign shows. Driven: SYS-statline/token-table (statline-prompt.json, `V-X-*`).
 */
export function calcExpNeededOld(level: number, expMod: number): number {
  const mul32 = (a: number, b: number): number => Number((BigInt(a) * BigInt(b)) & 0xffffffffn);
  const fits = (prod: number, total: number, mult: number): boolean => prod >= total && Math.trunc(prod / mult) === total;
  let total = Math.trunc((1000 * (expMod + 100)) / 100) >>> 0;
  for (let i = 0; i < level; i++) {
    let mult: number;
    let div: number;
    if (i === 0) [mult, div] = [1, 1];
    else if (i <= 24) [mult, div] = factTable("xp_modifiers")[i - 1]!;
    else {
      mult = i > 60 ? 105 : i > 52 ? 110 : 115;
      div = 100;
    }
    let prod = mul32(total, mult);
    if (fits(prod, total, mult)) {
      total = Math.trunc(prod / div);
    } else {
      total = Math.trunc(total / 100);
      prod = mul32(total, mult);
      if (fits(prod, total, mult)) {
        total = Math.trunc(prod / div);
      } else {
        total = Math.trunc(total / 100);
        total = mul32(Math.trunc(mul32(total, mult) / div), 100);
      }
      total = mul32(total, 100);
    }
  }
  return total | 0;
}

function xpModifierForLevel(level: number): readonly [number, number] {
  if (level >= 3 && level <= 26) return factTable("xp_modifiers")[level - 3]!;
  if (level <= 55) return [115, 100];
  if (level <= 58) return [109, 100];
  return [108, 100];
}

/**
 * Iterative XP calculation matching _NEW_CALC_EXP_NEEDED / CalcExpNeeded_STOCK.
 *
 * `expTable` = class_exp_modifier + race_exp_modifier + 100.
 * (MMUD-Explorer: nChart = nClassExp + 100 + nRaceExp, where class adds 100.)
 *
 * Special cases:
 * - Level 1: 0 XP needed
 * - Level 2: expTable * 10
 * - Level 3+: iterative multiply using numerator/denominator pairs
 */
export function xpNeededForLevel(
  targetLevel: number,
  expTable: number,
): number {
  const { billions, remainder } = xpNeededSplit(targetLevel, expTable);
  return billions * XP_RADIX + remainder;
}

/** The DLL splits 64-bit XP into billions (player+0x46b) and sub-billion remainder (player+0x46f). */
const XP_RADIX = 1_000_000_000;

/**
 * `_NEW_CALC_EXP_NEEDED` as the DLL's own (billions, remainder) pair — truth-table
 * proven on every class+race exp sum x level 0..120 (SYS-xp-leveling/xp-64bit,
 * new-calc-exp-needed.csv, 4,961 rows). The state is `(B, R)`; each level step (num/den) is:
 *   R1  = R*num/den, with the 32-bit-overflow rule above (R/100 first when R*num >= 2^32);
 *   add = (B*num*1e6) mod 2^32   — the billions are NOT scaled by num/den; the DLL folds
 *         B*num*1e6 into the remainder instead (a vanilla quirk: an exact scale would be
 *         B*num*1e7 for den=100), and the 32-bit product WRAPS once B*num > 4294 (B >= 38);
 *   (B, R) = divmod(R1 + add, 1e9) carried into B.
 * B is only non-zero from level 52 up (DLL arg 51, class+race sum 200); every step above level 27
 * has den = 100 (levels 3..26 are the only den != 100 steps and stay < 1e9), so the 1e6 factor is
 * fixed for every step that can see B > 0. (Level 27 is the first den = 100 step.)
 */
export function xpNeededSplit(
  targetLevel: number,
  expTable: number,
): { billions: number; remainder: number } {
  if (targetLevel <= 1) return { billions: 0, remainder: 0 };

  let r = expTable * 10;
  let b = 0;
  for (let level = 3; level <= targetLevel; level++) {
    const [num, den] = xpModifierForLevel(level);
    if (num === 0 || den === 0) continue;
    const prod = r * num;
    // DLL overflow path (_CALC_EXP_NEEDED, F-055): when `r * num` would exceed 32-bit unsigned,
    // the DLL first divides `r` by 100, multiplies, divides by `den`, then multiplies by 100 —
    // so high-level costs round DOWN to the nearest 100 (onset exactly L37).
    const r1 = prod > 0xffffffff
      ? Math.trunc((Math.trunc(r / 100) * num) / den) * 100
      : Math.trunc(prod / den);
    const add = (b * num * 1_000_000) % 0x1_0000_0000;
    const total = r1 + add;
    b += Math.floor(total / XP_RADIX);
    r = total % XP_RADIX;
  }
  return { billions: b, remainder: r };
}

/**
 * Stat points awarded per level from _TRAIN_LEVEL.
 * Level 1-10: 10 points, 11-20: 15 points, 21+: scales with level.
 */
export function statPointsForLevel(level: number): number {
  if (level <= 10) return 10;
  if (level <= 20) return 15;
  return Math.floor((level - 1) / 10 - 2) * 5 + 20;
}

/**
 * Total stat points earned from level 2 to current level.
 * Used for restat validation.
 */
export function totalStatPoints(level: number, raceBasePool: number): number {
  let total = raceBasePool;
  for (let lv = 2; lv <= level; lv++) {
    total += statPointsForLevel(lv);
  }
  return total;
}

/**
 * Cost to train FROM `currentLevel` to the next, in copper. PER-TRAINER,
 * not a flat constant: `currentLevel * (100 + shopMarkup)/2` copper (F-052 / IS-3).
 *
 * Oracle: the Newhaven generic Adventurer's Guild (ShopMarkUp 0) charges
 * `currentLevel*50` — confirmed at the SAME trainer for a Warrior AND a Mage (9+9
 * levels, every cost exact: L1=50c=5 silver, L8=400c=4 gold, L9=450c). A Mystic-
 * specific trainer (ShopMarkUp 300, F-031) charges `currentLevel*200`. The old flat
 * `currentLevel*200` was the Mystic rate applied to everyone — a 4x over-charge at the
 * starter trainer. `shopMarkup` is the shop's ShopMarkUp field (= its buy-price markup).
 *
 * SOURCE-CONFIDENCE Confirmed (SYS-xp-leveling/hp-gain, driven _TRAIN_LEVEL truth table
 * train-level.csv): every type-8 trainer in the shipped data (42 shops, markups 0..32760, each
 * level in range) diffed. The price is charged in SILVER — `_CHECK_CURRENCY`/`_DEDUCT_CURRENCY`
 * get it in the silver slot — so the copper cost is `floor(level*(100+markup)/20)*10`, i.e. the
 * old /2 formula floored to a whole silver. Invisible at even markups; the odd markup-9999
 * trainers (Etheral/Hydra/Amazon) charged 5040c at L1, not 5049c. Markup-driven, not classLimit:
 * the markup-300/classLimit-1 Warrior Training Room charges 200/level like the Mystic one.
 */
export function trainingCost(currentLevel: number, shopMarkup = 0): number {
  return Math.floor((currentLevel * (100 + shopMarkup)) / 20) * 10;
}

/**
 * Random per-level HP gain. The DLL rolls `genrnd(0, class[0x22]+1)` = `[0, MaxHP]`
 * (genrnd is .NET `Random.Next`, exclusive-top), accumulated into initial_hp_modifier
 * each level-up (character.md:434). There is NO MinHP term in the random roll — the
 * guaranteed per-level HP lives separately in the maxHp formula's `level*MinHP` term.
 *
 * IS-1 (intent-sweep, 2026-06-25): the prior `rng.roll(minHp, maxHp)` was wrong — for a
 * Warrior `roll(6,4)` returned ~5 flat (min>max, inclusive roll), never `[0,4]`. Oracle-
 * confirmed byte-exact: an hlvlwar (Human Warrior) L2->L10 capture traced exactly 8
 * `genrnd(0,5)` draws spanning {0,1,2,2,3,3,4,4} (genrnd-trace, MillionsOfExp-injected).
 * `rng.roll(0, maxHp)` is inclusive `[0, maxHp]` == `genrnd(0, maxHp+1)` and consumes one
 * draw (byte-exact-replay compatible, the F-028 genrnd convention: engine hi = oracle max-1).
 */
export function rollHpGain(maxHp: number, rng: Rng = defaultRng): number {
  // SYS-xp-leveling/hp-gain (driven _TRAIN_LEVEL truth table): the DLL's upper bound is
  // `class[0x22]+1`, forced to 0 when class[0x22] < -1, and MBBSEmu's genrnd clamps max<min to
  // min — so any maxHp < 0 is a genrnd(0,0) = 0 (still one draw). no-finding: every shipped
  // class has maxHpPerLevel 3..4; this only guards edited class data.
  return rng.roll(0, Math.max(0, maxHp));
}

/**
 * Apply one level's HP roll to the stored `initial_hp_modifier`. That field is a single
 * UNSIGNED BYTE in the player record (player+0x70d; `_CALCULATE_SECONDARY_STATS` adds it to
 * maxHp zero-extended), and `_TRAIN_LEVEL` adds the roll to it as a byte — so the sum wraps
 * mod 256 (driven: train-level.csv "award" sweep, starting bytes 252/255). Reachable only by an
 * extremely lucky high-level character (a max-4 class starts at 4 and averages +2/level, so ~200
 * at the MCV level cap of 100 — the cap option itself is clamped to 1..100), but vanilla wraps
 * and so do we — see the suspected-vanilla-bug note in systems/xp-leveling.md.
 */
export function addHpGain(initialHpModifier: number, gain: number): number {
  return (initialHpModifier + gain) & 0xff;
}

/**
 * The experience a final death or a reroll carries into the next character
 * (`_SAVE_PERMANENT_INFO`), as the DLL's (billions, remainder) pair. Only when the SET KEEP bit
 * and the MCV option KEEPEXP are both on (`keepExpEnabled`, callers' business) and the character is level 2 or more
 * (else the record holds zeros). The pair is the greater of
 *   - `_NEW_CALC_EXP_NEEDED(level >> 1, class + race modifiers)` with 1 added to its remainder (not carried), and
 *   - one tenth of the experience: `floor(billions / 10)` and `floor(remainder / 10) + (billions % 10) * 1e8` (32-bit),
 * compared as (billions, remainder), the first winning ties. `expTable` is `class.expModifier + 100 + race.expModifier`
 * (the engine's `xpNeededSplit` argument is the DLL's plus one). Driven over keep x level x experience x class / race:
 * save-permanent-info.json (player/retainedExp.drivenTrace.test.ts). Replaces the 10%-or-half-level `max` that had no
 * caller and no `+ 1`.
 */
export function retainedExp(level: number, xp: number | XpPair, expTable: number): { billions: number; remainder: number } {
  if (level < 2) return { billions: 0, remainder: 0 };
  const needed = xpNeededSplit((level >> 1) + 1, expTable);
  const needRemainder = needed.remainder + 1;
  // A split pair (player/xpPair.ts) divides as the DLL pair: with billions % 10 == 9 its tenth is a split pair too.
  const b = typeof xp === "number" ? Math.floor(xp / XP_RADIX) : xp.billions;
  const r = typeof xp === "number" ? xp % XP_RADIX : xp.remainder;
  const tenthBillions = Math.floor(b / 10);
  const tenthRemainder = (Math.floor(r / 10) + (b % 10) * 100_000_000) >>> 0;
  const takeNeeded = tenthBillions < needed.billions || (tenthBillions === needed.billions && tenthRemainder <= needRemainder);
  return takeNeeded ? { billions: needed.billions, remainder: needRemainder } : { billions: tenthBillions, remainder: tenthRemainder };
}

/**
 * CP (Character Points) cost to raise a stat from base to target.
 * Tiered system from _STAT_AMOUNT_USED (DLL, 247 bytes):
 *   Points 1-10 above base: 1 CP each
 *   Points 11-20: 2 CP each
 *   Points 21-30: 3 CP each
 *   ... and so on in 10-point tiers.
 */
export function cpCostForStat(base: number, target: number): number {
  if (target <= base) return 0;
  const above = target - base;
  let cost = 0;
  let remaining = above;
  let tier = 1;
  while (remaining > 0) {
    const inTier = Math.min(10, remaining);
    cost += inTier * tier;
    remaining -= inTier;
    tier++;
  }
  return cost;
}

/**
 * Total CP spent across all 6 stats given base and current values.
 */
export function totalCpSpent(
  base: { str: number; int: number; wil: number; hea: number; agi: number; chr: number },
  current: { str: number; int: number; wil: number; hea: number; agi: number; chr: number },
): number {
  let total = 0;
  for (const key of ["str", "int", "wil", "hea", "agi", "chr"] as const) {
    total += cpCostForStat(base[key], current[key]);
  }
  return total;
}

/**
 * Max stat points purchasable for a single stat given available CP
 * and the number of points already above base.
 */
export function maxStatBuyable(cpAvailable: number, alreadyAboveBase: number): number {
  let cp = cpAvailable;
  let bought = 0;
  let tier = Math.floor(alreadyAboveBase / 10) + 1;
  let posInTier = alreadyAboveBase % 10;

  while (cp > 0) {
    const spotsInTier = 10 - posInTier;
    const affordable = Math.floor(cp / tier);
    const take = Math.min(spotsInTier, affordable);
    if (take <= 0) break;
    bought += take;
    cp -= take * tier;
    posInTier = 0;
    tier++;
  }
  return bought;
}

/**
 * Lives remaining after death. Each death decrements lives.
 * Lives <= 0 = permadeath (character deleted).
 */
export function isPermadeath(livesRemaining: number): boolean {
  return livesRemaining <= 0;
}

/** WCCMMUD.MSG option 0x25 `XTRALVL` (spare levels of experience allowed before training, shipped 2) ->. */
export const xtraLevelsBeforeTraining = (): number => sysopOptions.XTRALVL;

/**
 * DLL `_ADD_EXPERIENCE` gate (-1376): an announced, non-zero award is refused
 * outright when the player's CURRENT xp is strictly above
 * `_NEW_CALC_EXP_NEEDED(level + XTRALVL)` — the award that crosses the cap still lands.
 * `_NEW_CALC_EXP_NEEDED(n)` is `xpNeededForLevel(n + 1)` (see dllTruthTable.test.ts).
 */
export function experienceAwardRefused(xp: number | XpPair, level: number, expTable: number): boolean {
  // compares (expbil, exprem) lexicographically (the announced call, so both clauses): a split pair
  // from the quest-131 take-back (player/xpPair.ts) is not its total. A plain number is a normalised pair.
  const have = typeof xp === "number" ? xp : xpLexKey(xp);
  const need = xpNeededSplit(level + sysopOptions.XTRALVL + 1, expTable);
  return typeof xp === "number" ? have > need.billions * XP_RADIX + need.remainder : have > xpLexKey(need);
}
