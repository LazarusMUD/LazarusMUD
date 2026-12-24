import { AttackResult, AttackType } from "../types/common.js";
import type { AttackResultData, FighterStruct, Player } from "../types/player.js";
import { attackTypeStrategy } from "./attackTypes.js";
import {
  calculateDamage,
  criticalDamageRange,
  dodgeChance,
  effectiveCritChance,
  hitChance,
  hitChanceType4,
  negativeDefenseOverride,
  swingsPerRound,
} from "./formulas.js";

// Canonical RNG seam lives in ../util/rng.ts (Faithfulness D7). Imported here and
// re-exported so the many existing `from "../combat/resolve.js"` importers keep working.
import { defaultRng, type Rng } from "../util/rng.js";
import { s16 } from "../util/int16.js";
export { defaultRng };

export type { Rng };

/**
 * MajorBBS `genrnd(low, high)` returns an integer in **[low, high)** — the top is
 * EXCLUSIVE. The engine's `Rng.roll` is inclusive [min, max], so to mirror genrnd
 * we cap the top at `high - 1`. (F-028, oracle-confirmed: a club with maxDamage 8
 * deals 3-7, never 8 — 141 samples vs the practice dummy. The damage roll is
 * genrnd(minDamage, maxDamage), so the stored maxDamage is the exclusive bound.)
 * Still consumes exactly one roll, so the RNG stream stays aligned with the old
 * inclusive call — only the top value shifts down by one.
 */
export function genrnd(rng: Rng, low: number, high: number): number {
  return rng.roll(low, high > low ? high - 1 : low);
}

/**
 * An INERT combat alignment draw (ADR-0006 P5.1). Performs exactly one
 * `genrnd(low, high)` — same args, same stream position — but ONLY when the RNG
 * is in alignment mode (`alignment !== false`); a playable RNG (`playableRng`,
 * `alignment: false`) skips it entirely. The result is always discarded: these
 * draws (wound-descriptor, monster morale/flee, phantom swing) have no
 * observable effect and exist solely to keep the replay stream matched to the
 * DLL. Centralising the flag check here keeps the playable/replay boundary in
 * one place instead of scattered `if` guards at every call site.
 */
export function alignmentDraw(rng: Rng, low: number, high: number): void {
  if (rng.alignment !== false) genrnd(rng, low, high);
}

export function resolveAttack(
  attacker: FighterStruct,
  defender: FighterStruct,
  attackType: AttackType,
  rng: Rng = defaultRng,
): AttackResultData {
  // Draw order mirrors the DLL `_CALCULATE_ATTACK` exactly (one genrnd per draw),
  // which is the prerequisite for byte-exact replay (ADR-0003;
  // docs/mechanics/combat-rng-draw-order.md):
  //   1. hit          genrnd(1,100)              — always
  //   2. neg-dodge     genrnd(0,100)              — only if defender.defense < 0
  //   3. crit          genrnd(0,100)              — always ON A HIT (the kick/jumpkick/
  //                                                 backstab exclusion zeroes the CHANCE,
  //                                                 not the draw)
  //   4. damage        genrnd(0,range)+min        — always on a hit
  //   5. dodge         genrnd(0,100)              — on a hit, only if defender.dodge > 0;
  //                                                 a dodge DISCARDS the crit+damage rolls
  const miss = (): AttackResultData => ({
    result: AttackResult.Miss,
    damage: 0,
    rawDamage: 0,
    attackCost: attacker.energyCost,
    attackType,
  });

  // Draw 1: hit roll (always). DLL hits when the roll is BELOW the hit-% window.
  const hitRoll = genrnd(rng, 1, 100);

  // F-115: the type-4 backstab swing (before decay) computes its hit window from a
  // DIFFERENT curve than an ordinary attack (`_CALCULATE_ATTACK` :26139-26178, the
  // `type==4` branch): `clamp(attackerBackstabStat - defenderResist, 10, 99)`, compared
  // against the SAME single genrnd(1,100) already drawn above — there is NO extra,
  // BSDefence-specific RNG draw, so the ADR-0003 stream is unchanged. attackerBackstabStat
  // and defenderResist are precomputed onto the fighters (buildPlayerFighter /
  // buildMonsterFighter). Only the initiating swing arrives here as Backstab — the decay
  // passes Normal for later swings, which fall through to the ordinary curve. Fidelity
  // Unverified (ADR-0004): the defender's `monster.ac` mapping is ASSUMED (F-037/F-076
  // trap) pending an armored-vs-unarmored backstab capture. Guarded on `backstabStat`
  // being defined so unit-test fighters built without it keep the ordinary curve.
  //
  // F-076: the ORDINARY TO-HIT threshold reads the defender's ARMOR CLASS (`defense`), NOT
  // its dodge. Draw 2: negative-defense auto-hit check — gated on field 0x14 = `dodge` < 0
  // (the DLL's `&&` short-circuit, offset 1E5D). It can widen the hit window to a
  // near-certain hit. NOTE the two DLL fields are distinct: `defense` (armor class) sizes
  // the normal hit window; `dodge` (field 0x14) triggers this neg-def override and, later,
  // the dodge roll (212C).
  //
  // F-141: the ordinary curve reads the defender's to-hit defense PLUS its bonus AC (word [2],
  // ) and the attacker's accuracy PLUS the defender's word [0x118]
  // (`attackerAccuracyAdjust`). The type-4 branch reads neither.
  const typeFour = attackType === AttackType.Backstab && attacker.backstabStat !== undefined;
  let hitThreshold = typeFour
    ? hitChanceType4(attacker.backstabStat!, defender.backstabResist ?? 0)
    : hitChance(
        // -1dce: `adj = typeAdjust(bash -15 / smash -25); adj += defender.word[0x118]` is a
        // 16-bit add; the hit window then squares the LONG sum `w0 + adj` (F-108 a, driven).
        attacker.accuracy + s16((defender.attackerAccuracyAdjust ?? 0) + attackTypeStrategy(attackType).accuracyAdjust),
        defender.defense + defender.bonusAc,
      );
  if (defender.dodge < 0) {
    if (negativeDefenseOverride(defender.dodge, genrnd(rng, 0, 100))) {
      hitThreshold = 99;
    }
  }
  if (hitRoll >= hitThreshold) return miss();

  // Draw 3: crit roll (always on a hit). F-032: backstab/bash/smash force crit
  // chance to 0 — but the roll is still consumed (the chance, not the draw, is gated).
  const critEligible =
    attackType !== AttackType.Backstab &&
    attackType !== AttackType.Bash &&
    attackType !== AttackType.Smash;
  const critPct = critEligible ? effectiveCritChance(attacker.critChance) : 0;
  const isCrit = genrnd(rng, 0, 100) < critPct;

  const martial =
    attackType === AttackType.Punch ||
    attackType === AttackType.Kick ||
    attackType === AttackType.Jumpkick;

  // F-072: the damage roll is INCLUSIVE (`min + genrnd(0, (max-min)+1)` → [min,max]) for
  // martial AND any attacker flagged `inclusiveDamage` — monsters, and (2026-09-27) every
  // player fighter, whose bounds are now the DLL's words [8]/[9] after the STR adjustment
  // (`_MOVE_PLAYER_TO_FIGHTER` :25499, driven byte-exact). The old weapon "-1" (F-028) was
  // that STR term at STR 40. The EXCLUSIVE branch below remains only for hand-built fighters.
  const inclusive = martial || attacker.inclusiveDamage === true;

  // F-108: the type-4 backstab FIRST swing substitutes the damage bounds
  // (`_MOVE_PLAYER_TO_FIGHTER` 25660-25675, precomputed onto the fighter in
  // buildPlayerFighter) and rolls them INCLUSIVELY (GENRDN(0,max-min+1)+min). Only the
  // initiating swing arrives here as Backstab — the decay (resolveRound / autocombat's
  // engagement reset, `_ATTACK_USER_MONSTER` applied==4→5) passes Normal for
  // every later swing, so this leaves all other paths untouched. Backstab is crit-
  // INELIGIBLE (critEligible above), so isCrit is false here and the crit branch below
  // keeps using the ordinary bounds.
  const backstab = attackType === AttackType.Backstab && attacker.backstabMaxDamage !== undefined;
  const rollMin = backstab ? (attacker.backstabMinDamage ?? attacker.minDamage) : attacker.minDamage;
  // the same clamp on the plain range (unconditional): a minimum above the maximum raises the maximum to it.
  // The weapon form's max is the DLL's + 1 (F-028), so there the clamped DLL max is rollMin + 1 (draw genrnd(0, 1)).
  const rawMax = backstab ? attacker.backstabMaxDamage! : attacker.maxDamage;
  const rollMax = inclusive || backstab ? Math.max(rawMax, rollMin) : Math.max(rawMax, rollMin + 1);
  const rollInclusive = backstab ? true : inclusive;

  // Draw 4: damage roll (always on a hit). Forms are oracle-pinned:
  let rawDamage: number;
  if (isCrit) {
    // F-034: crit reuses the DLL's UNIFIED damage line (_CALCULATE_ATTACK 26182-26188):
    // it sets min'=fighterMax*2, max'=fighterMax*4, then rolls genrnd(0,(max'-min')+1)+min'
    // — an INCLUSIVE [min',max']. The catch is `fighterMax`: for a WEAPON it's the EXCLUSIVE
    // bound maxDamage-1 (the same value the normal weapon roll tops out at, F-028), but for
    // MARTIAL it's the true inclusive maxDamage. So weapon crit = [2*(max-1),4*(max-1)],
    // NOT [2*max,4*max]. ORACLE-CONFIRMED 2026-06-28 (club Min20/Max40 + Crits vs the room-206
    // dummy): crit floor 78 = 2*39 (impossible under [80,*]), damage draw genrnd(0,79) →
    // [78,156]; the engine's old [80,160] was one tier too high. Martial is unchanged
    // (Mystic max-8 still crits 16..32, reaching 32 = 4*8). See fixtures/byte-exact/
    // weapon-crit-club.json + docs/mechanics/combat-rng-draw-order.md.
    const effMax = inclusive ? attacker.maxDamage : attacker.maxDamage - 1;
    // calculate_attack: `mindmg = maxdmg * 2; maxdmg *= 4` in 16-bit words, then `if (mindmg > maxdmg) maxdmg = mindmg`
    // - a max whose 4x wraps past 16 bits (a skill or bonus far beyond the shipped values) leaves the crit range as the single value 2 * max. For a
    // non-positive max the clamp changes no draw (genrnd(0, n <= 1) is one value) and the damage is 0 either way, but it is the DLL's.
    // Driven: SYS-martial-arts/boosted-swing (combat/boostedSwing.drivenTrace.test.ts bst-neg-skill / bst-ovf-skill / bst-lowstr).
    const critRange = criticalDamageRange(effMax);
    const critMin = s16(critRange.min);
    const critMax = Math.max(s16(critRange.max), critMin);
    // genrnd(0,(critMax-critMin)+1) == rng.roll(0, critMax-critMin) == [0, 2*effMax];
    // +critMin → [critMin, critMax] inclusive, byte-exact (genrnd arg = 2*effMax+1 = 79).
    rawDamage = critMin + genrnd(rng, 0, critMax - critMin + 1);
  } else if (rollInclusive) {
    // F-030 (byte-exact, ADR-0003): martial NORMAL damage uses the DLL's SAME unified
    // damage line as weapons (_CALCULATE_ATTACK 26188: `GENRDN(0,(max-min)+1)+min`), so
    // the recorded genrnd RESULT is the 0-based part and `min` is ADDED after — the
    // engine must decompose it identically to replay the oracle trace (replayRng returns
    // the [0,range] result, not the final damage). It differs from the weapon path ONLY
    // in the fighter MAX loaded: martial loads the INCLUSIVE max (no F-028 -1), so the
    // genrnd arg is (max-min)+1 → damage [min,max] inclusive (oracle L10 Mystic 3-8,
    // reaching 8). Distribution-identical to the old `rng.roll(min,max)` but now
    // byte-exact. (Weapon = `min + genrnd(0,max-min)`; the +1 is the sole difference.)
    rawDamage = rollMin + genrnd(rng, 0, rollMax - rollMin + 1);
  } else {
    // F-028 (byte-exact refinement, ADR-0003 — club-vs-dummy fixture): the DLL draws
    // damage as genrnd(0, max-min) and ADDS min — NOT genrnd(min,max). Same one draw and
    // same distribution [min, max-1], but the recorded genrnd RESULT is the [0,range) part,
    // so the engine must decompose it identically to replay the oracle trace and to match
    // the DLL's genrnd args (alignmentDiff). Exclusive top still holds (club data-max 8 -> 3-7).
    rawDamage = rollMin + genrnd(rng, 0, rollMax - rollMin);
  }
  // F-035: the kick/jumpkick multiplier is applied PRE-ROLL to the bounds in
  // buildPlayerFighter (so it also feeds the crit range), NOT post-roll here.

  // Draw 5: dodge roll — AFTER crit+damage, only when the defender can dodge. The DLL
  // rolls dodge last and, on success, throws away the crit+damage it already rolled.
  if (defender.dodge > 0) {
    // F-140: the dodge chance divides by the attacker's fighter word [0] (
    // 26195), which on a type-4 swing IS the backstab stat (`_MOVE_PLAYER_TO_FIGHTER` loads it
    // there), not the ordinary accuracy.
    const dodgePct = dodgeChance(
      defender.dodge,
      typeFour ? attacker.backstabStat! : attacker.accuracy,
      attackType,
    );
    if (genrnd(rng, 0, 100) < dodgePct) {
      return {
        result: AttackResult.Dodge,
        damage: 0,
        rawDamage: 0,
        attackCost: attacker.energyCost,
        attackType,
      };
    }
  }

  const damage = calculateDamage(
    attacker.minDamage,
    attacker.maxDamage,
    defender.absorption,
    rawDamage,
    // F-108 (a): `_CALCULATE_ATTACK` multiplies the DR-reduced roll by 3 (bash) / 5 (smash).
    attackType,
  );

  return {
    result: isCrit ? AttackResult.Critical : AttackResult.Hit,
    damage,
    rawDamage,
    attackCost: attacker.energyCost,
    attackType,
  };
}

export interface RoundResult {
  attacks: AttackResultData[];
  totalDamage: number;
  /** Player rounds: the target got up from a SMASH knock-down at the round's start (combat/smashDown.ts); its line comes first. */
  rose?: boolean;
  /** Monster rounds: spell ids a cast slot or the between-round table picked that are outside the modelled set
   * (SYS-monster-spellcasting/cast-effects), skipped with no draws. */
  unmodelledCasts?: number[];
  /** Monster rounds: the closing 63A5 `GENRDN(1,100)` that re-locks or clears the target (absent = not drawn). */
  lockRoll?: number;
  /** Monster rounds (F-290): how many times a cast's text block killed the victim inline (`onScriptKill`); `attacks` then holds only what came after the last. */
  scriptKills?: number;
  /** Monster rounds with `scriptKills`: the victim the round ended over (the same player after a respawn, a cleared stand-in after a deletion). */
  victim?: Player;
  /** Player rounds with a hook: a swing's applied damage took the monster to 0 or below (`_CHECK_KILL_MONSTER` runs only after a blow of 1+ applied). */
  killed?: boolean;
  /** Player rounds: a hook's `afterHit` ended the round (`local_29`, the swinger below 0 HP): no tail draws follow. */
  broken?: boolean;
  /** Player rounds with a `rebuild` hook: the attacker as last rebuilt (the tail's phantom swing uses it). */
  attacker?: FighterStruct;
  /** Player rounds: the defender as an `afterLock` cast rebuilt it (the tail's phantom swing uses it). */
  defender?: FighterStruct;
  /** Player rounds: an `afterLock` cast changed the swing total (the tail's cap test uses it). */
  swings?: number;
  /** Player rounds: an `afterLock` cast killed the monster through its own death pipeline (no melee kill credit follows). */
  castKilled?: boolean;
}

/**
 * F-070: the player swing's 48D3 draw. `_ATTACK_USER_MONSTER` draws it inside the damage branch, after
 * `_CHECK_KILL_MONSTER` finds the monster alive: a swing that deals 1+ damage and does not kill.
 * Live 2026-10-15 (reselect-trace.csv): 91 of 91 such swings drew it; no miss, glance or phantom swing did.
 */
/**
 * What a swing's weapon branch did outside the blow (an Auto Use cast, combat/weaponAutoUse.ts): `damage` = the HP it took off the
 * monster (later blows are capped at what is left), `killed` = its own death pipeline ran (`check_kill_monster`
 * the round ends, no tail), `swings` = the round's new swing total (the cast spent the energy the loop tests), `defender` = the
 * monster rebuilt (its slot spells changed; `move_monster_to_fighter` after every blow).
 */
export interface AfterLockEffect {
  damage?: number;
  killed?: boolean;
  swings?: number;
  defender?: FighterStruct;
}

export interface SwingLockHook {
  /** The monster's HP before the round: a swing that brings it below 1 ends the round (no later swings, no draw). */
  hp: number;
  /** The drawn roll; the caller applies the lock (`_ATTACK_USER_MONSTER`). Absent = no draw. */
  onRoll?: (roll: number) => void;
  /**
   * Called after the kill test, before the draw: false = the monster is enslaved (+0x120 bit 0), so this swing
   * draws nothing (and the caller ends the Enslave when its owner is the swinger). Absent = true.
   */
  beforeRoll?: () => boolean;
  /**
   * Called on a swing of 1+ damage before the kill test (the monster's damage shield, which draws): true
   * the round ends after this swing (`local_29`); the swing's kill test and lock draw still run. Absent = false.
   */
  afterHit?: (attack: AttackResultData) => boolean;
  /**
   * Called after the lock draw on a swing that left the monster alive: the wielded weapon's branch (
   * attack_user_monster: ability 8 heals the swinger by the damage, ability 114 casts at the monster). `dealt` = the damage the
   * round has applied so far, `swung` = the swings applied so far. A cast reports what it did (`AfterLockEffect`). Absent = none.
   */
  afterLock?: (attack: AttackResultData, dealt: number, swung: number) => AfterLockEffect | void;
  /**
   * The fighter rebuild after every applied swing (`_MOVE_PLAYER_TO_FIGHTER`): a new attacker when its inputs
   * changed this round (the shield taking HP to 0 drops the HP > 0 encumbrance accuracy), else undefined. Absent = none.
   */
  rebuild?: () => FighterStruct | undefined;
  /**
   * The defender the round's FIRST blow reads, when it differs (a SMASH-downed monster's penalised AV / DV, combat/smashDown.ts):
   * the fighters are rebuilt after every blow, so the later blows read `defender`. Absent = `defender` throughout.
   */
  firstDefender?: FighterStruct;
}

export function resolveRound(
  attacker: FighterStruct,
  defender: FighterStruct,
  attackType: AttackType = AttackType.Normal,
  rng: Rng = defaultRng,
  // Explicit swing count for the energy-accumulator path (player combat spends a
  // carry-over energy pool; timing-and-ticks.md). Omitted → the legacy fixed
  // swingsPerRound(energyCost) (still used by the monster/flee path).
  swings?: number,
  // F-069 (opt-in): after each swing that leaves the monster alive, the DLL's
  // player-attack wrapper `_ATTACK_USER_MONSTER` draws ONE `genrnd(1,100)` — the
  // per-swing monster MORALE/FLEE check (runtime seg 0009 offset 48D3). It is
  // INERT for the practice dummy (never flees), so the engine consumes+discards it
  // for RNG-stream alignment only, exactly like the descriptor draw above. Off by
  // default so resolveRound's OTHER callers (flee.ts monster free-attack, direct
  // unit tests) are unchanged; ONLY the real autocombat player path opts in. The
  // full monster-flee subsystem (act on the roll) is deferred — see F-070 +
  // docs/mechanics/combat-rng-draw-order.md (#wrapper-draw-conditions-decoded).
  moraleRoll: boolean | SwingLockHook = false,
  // F-108: the type the round DECAYS to after the type-4 backstab first swing. The
  // DLL's `_ATTACK_USER_MONSTER` (applied==4→5, lines 27404-27406) reverts
  // type 4 to 5 immediately after the initiating swing's damage calc, so swings 2+ of
  // the SAME round are ordinary attacks. Defaults to Normal (type 5). Only consulted
  // when `attackType` is Backstab; irrelevant to every other caller.
  decayedType: AttackType = AttackType.Normal,
): RoundResult {
  let numSwings = swings ?? swingsPerRound(attacker.energyCost);
  const attacks: AttackResultData[] = [];
  const first = attacker;
  const firstDefender = defender;
  let totalDamage = 0;
  let killed = false;

  for (let i = 0; i < numSwings; i++) {
    // F-108 first-swing decay: only swing 0 keeps the commanded Backstab type; later
    // swings this round revert. (Non-backstab rounds are unaffected — swingType == attackType.)
    const swingType = attackType === AttackType.Backstab && i > 0 ? decayedType : attackType;
    // Draw 0 (per swing): the wound-descriptor draw. The DLL's per-swing loop
    // (`_ATTACK_USER_MONSTER`, runtime seg 0009) calls (Ghidra
    // offset 0x21D7) BEFORE `_CALCULATE_ATTACK` — one `genrnd(0,100)` per swing (hit OR
    // miss: the oracle trace shows it once/swing, e.g. 285 descriptor draws vs 282
    // hit-crit-damage on hits). It maps the roll to a message-id + value (
    // 0002) that are STRCPY'd into combat buffers — but those buffers are NOT surfaced in
    // observable PvE (attacker self-view, martial self-view, and a bystander's third-person
    // view all show ZERO descriptor text; fidelity-ledger.md, 2026-07-02). So the draw is
    // INERT to gameplay output; the engine consumes it purely for RNG-stream alignment
    // (replicating the DLL's genrnd consumption, NOT gaming a test) and discards the
    // result, leaving the invisible descriptor unmodeled. (no-finding: inert draw — every captured view shows zero descriptor text.) This is why a full multi-swing
    // byte-exact replay needs 4 draws/swing (descriptor→hit→crit→damage), not 3. It does
    // NOT scale damage and has no player-visible effect. Order confirmed in the trace:
    // 21D7(0,100) → 1E44 hit(1,100) → 1FD8 crit(0,100) → 2059 damage.
    // P5.1: gated as an alignment draw — fires under replay/tests, skipped on the
    // playable path (no oracle stream to stay matched to).
    alignmentDraw(rng, 0, 100);
    const swingDefender = i === 0 && typeof moraleRoll === "object" && moraleRoll.firstDefender ? moraleRoll.firstDefender : defender;
    const result = resolveAttack(attacker, swingDefender, swingType, rng);
    // `_ATTACK_USER_MONSTER` caps the blow at the monster's remaining HP before applying it, so a monster already
    // at 0 takes none and one below 0 is raised to 0 (a negative `applied`). The hit line shows the rolled damage; a hit capped to
    // nothing takes the plain-miss branch (:3128), not the kill test. Driven: attack_user_monster_dead.json (shield-kill-monster-swing).
    let applied = result.damage;
    let entry = result;
    if (typeof moraleRoll === "object" && applied > moraleRoll.hp - totalDamage) {
      applied = moraleRoll.hp - totalDamage;
      if (applied < 1 && result.damage >= 1) entry = { ...result, result: AttackResult.Miss, damage: 0 };
    }
    attacks.push(entry);
    totalDamage += applied;

    // F-069/F-070: the 48D3 draw, AFTER the swing resolves. With a hook it is the target re-lock decision: drawn
    // for a swing of 1+ damage that leaves the monster alive, and a kill ends the round (`_CHECK_KILL_MONSTER`).
    // `true` keeps the legacy unconditional inert draw (replay/tests only).
    if (typeof moraleRoll === "object") {
      if (applied >= 1) {
        const stop = moraleRoll.afterHit?.(result) === true;
        if (moraleRoll.hp - totalDamage < 1) { killed = true; break; }
        if (moraleRoll.beforeRoll?.() !== false) moraleRoll.onRoll?.(genrnd(rng, 1, 100));
        const fx = moraleRoll.afterLock?.(result, totalDamage, attacks.length);
        if (fx) {
          totalDamage += fx.damage ?? 0;
          if (fx.swings !== undefined) numSwings = fx.swings;
          if (fx.defender) defender = fx.defender;
          if (fx.killed) return { attacks, totalDamage, castKilled: true, ...rebuilt() };
        }
        if (stop) return { attacks, totalDamage, broken: true, ...rebuilt() };
      }
      attacker = moraleRoll.rebuild?.() ?? attacker;
    } else if (moraleRoll) alignmentDraw(rng, 1, 100);
  }

  return { attacks, totalDamage, ...(killed ? { killed } : {}), ...rebuilt() };

  function rebuilt(): Partial<RoundResult> {
    return {
      ...(attacker !== first ? { attacker } : {}),
      ...(defender !== firstDefender ? { defender } : {}),
      ...(swings !== undefined && numSwings !== swings ? { swings: numSwings } : {}),
    };
  }
}
