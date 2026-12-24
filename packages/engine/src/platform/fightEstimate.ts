/**
 * SYS-platform-beta/monster-level-rework (design: mmud/docs/ideas/monster-level-rework.md "Design (s676)", P2): the fight
 * estimate. Pure, no tick path, no RNG: the exact damage distributions of one swing, one round and one fight between a
 * built player fighter and a monster, from the engine's own combat arithmetic. Nothing in the game reads it; it rates
 * monsters for the client's loops (a host-side model, D1: the game has no monster level).
 *
 * Every input is the engine's, never a copy of a formula:
 *  - the fighters: combat/fighter.ts `buildPlayerFighter` / `buildMonsterFighter` and combat/autocombat.ts
 *    `buildMonsterSwingDefender` (the caller builds them exactly as the autocombat round does);
 *  - one swing: combat/resolve.ts `resolveAttack`'s five draws, read here as probabilities over the same helpers
 *    (formulas.ts `hitChance`, `effectiveCritChance`, `dodgeChance`, `negativeDefenseOverride`, `criticalDamageRange`,
 *    `calculateDamage`) and `genrnd`'s bounds (resolve.ts: `genrnd(lo, hi)` = `rng.roll(lo, hi - 1)`);
 *  - the player's swings per round: autocombat.ts `swingCount` over the carried-over energy pool (world/playerTicks.ts
 *    energyRegen: + maxEnergy per ENERGY round, kept over in combat);
 *  - the monster's round: autocombat.ts `resolveMonsterRound` (`pickActionSlot`'s cumulative table, slot types, the
 *    pre-swing and post-swing energy tests) with the F-077 carry-over (`_ENERGY_UPDATE_MONSTER`).
 * The fightEstimate.test.ts samples of `resolveAttack` / `resolveMonsterRound` hold the two in step.
 *
 * Not modelled (each flagged in the result, part 2's rows): monster spells (D8: a spell slot spends its iteration and
 * deals 0 here; `unmodelledSpellShare`), on-hit spells, damage shields, the player's own spells (casters' attack and heal
 * spells), backstab's first swing, smash-downs, monster flee and in-fight regeneration. The fight is a rested 1:1.
 */
import { AttackType, MAX_ENERGY, MAX_SWINGS } from "../types/index.js";
import type { FighterStruct, Player } from "../types/index.js";
import type { GameData, MonsterTemplate } from "../types/templates.js";
import { attackTypeStrategy } from "../combat/attackTypes.js";
import {
  calculateDamage,
  criticalDamageRange,
  dodgeChance,
  effectiveCritChance,
  hitChance,
  negativeDefenseOverride,
} from "../combat/formulas.js";
import { buildMonsterSwingDefender, swingCount } from "../combat/autocombat.js";
import { buildMonsterFighter, buildPlayerFighter, effectiveAttackType, playerAlignmentClass } from "../combat/fighter.js";
import { heldDynamicMap, userAbilityMap } from "../player/stats.js";
import { spawnMonster } from "../world/spawn.js";
import { mulberry32 } from "../util/rng.js";
import { s16 } from "../util/int16.js";

/** A damage distribution: `pmf[d]` = the chance of exactly `d` damage. Sums to 1. */
export type Pmf = number[];


/** `genrnd(lo, hi)` as resolve.ts draws it: `rng.roll(lo, hi > lo ? hi - 1 : lo)`, so the inclusive outcome bounds. */
const genrndBounds = (lo: number, hi: number): [number, number] => [lo, hi > lo ? hi - 1 : lo];
/** P(genrnd(lo, hi) satisfies `ok`), the draw uniform over its bounds. */
function drawChance(lo: number, hi: number, ok: (r: number) => boolean): number {
  const [a, b] = genrndBounds(lo, hi);
  let n = 0;
  for (let r = a; r <= b; r++) if (ok(r)) n++;
  return n / (b - a + 1);
}

const add = (pmf: Pmf, d: number, p: number): void => {
  if (p <= 0) return;
  while (pmf.length <= d) pmf.push(0);
  pmf[d] += p;
};

/** One swing's raw parts, for the page and the hand-worked test. */
export interface SwingOdds {
  hit: number;
  crit: number;
  dodge: number;
  /** Mean damage of one swing (misses and dodges count 0). */
  mean: number;
}

/**
 * One swing of `att` at `def` under `type` (Normal, or a martial type the attacker's own build chose): the exact
 * distribution of `resolveAttack(...).damage`. Backstab's type-4 first swing is not modelled (the caller passes Normal; SYS-platform-beta/monster-level-rework part 2).
 */
export function swingPmf(att: FighterStruct, def: FighterStruct, type: AttackType = AttackType.Normal): { pmf: Pmf; odds: SwingOdds } {
  // Draw 1 + 2: the hit window (resolve.ts :103-115), widened to 99 by the negative-dodge override.
  const window = hitChance(
    att.accuracy + s16((def.attackerAccuracyAdjust ?? 0) + attackTypeStrategy(type).accuracyAdjust),
    def.defense + def.bonusAc,
  );
  const hitIn = (th: number) => drawChance(1, 100, (r) => r < th);
  const override = def.dodge < 0 ? drawChance(0, 100, (r) => negativeDefenseOverride(def.dodge, r)) : 0;
  const pHit = override * hitIn(99) + (1 - override) * hitIn(window);

  // Draw 3: the crit roll; bash / smash / backstab zero the chance (resolve.ts :119-124).
  const critEligible = type !== AttackType.Backstab && type !== AttackType.Bash && type !== AttackType.Smash;
  const critPct = critEligible ? effectiveCritChance(att.critChance) : 0;
  const pCrit = drawChance(0, 100, (r) => r < critPct);

  // Draw 4: the damage bounds (resolve.ts :126-188).
  const martial = type === AttackType.Punch || type === AttackType.Kick || type === AttackType.Jumpkick;
  const inclusive = martial || att.inclusiveDamage === true;
  const rollMin = att.minDamage;
  const rollMax = inclusive ? Math.max(att.maxDamage, rollMin) : Math.max(att.maxDamage, rollMin + 1);
  const normal = inclusive ? genrndBounds(0, rollMax - rollMin + 1) : genrndBounds(0, rollMax - rollMin);
  const effMax = inclusive ? att.maxDamage : att.maxDamage - 1;
  const cr = criticalDamageRange(effMax);
  const critMin = s16(cr.min);
  const critMax = Math.max(s16(cr.max), critMin);
  const critDraw = genrndBounds(0, critMax - critMin + 1);

  // Draw 5: the dodge, which throws the rolled damage away (resolve.ts :192-211).
  const pDodge = def.dodge > 0 ? drawChance(0, 100, (r) => r < dodgeChance(def.dodge, att.accuracy, type)) : 0;

  const pmf: Pmf = [0];
  pmf[0] = 1 - pHit + pHit * pDodge;
  const landed = pHit * (1 - pDodge);
  const spread = (lo: number, [a, b]: [number, number], p: number) => {
    const each = p / (b - a + 1);
    for (let r = a; r <= b; r++) add(pmf, calculateDamage(att.minDamage, att.maxDamage, def.absorption, lo + r, type), each);
  };
  spread(rollMin, normal, landed * (1 - pCrit));
  spread(critMin, critDraw, landed * pCrit);
  return { pmf, odds: { hit: pHit, crit: pCrit, dodge: pDodge, mean: meanOf(pmf) } };
}

export const meanOf = (pmf: Pmf): number => pmf.reduce((a, p, d) => a + p * d, 0);

/** The sum of two independent damages. */
export function convolve(a: Pmf, b: Pmf): Pmf {
  const out: Pmf = new Array(a.length + b.length - 1).fill(0);
  for (let i = 0; i < a.length; i++) {
    if (a[i] === 0) continue;
    for (let j = 0; j < b.length; j++) out[i + j] += a[i] * b[j];
  }
  return out;
}

function mix(parts: { w: number; pmf: Pmf }[]): Pmf {
  const out: Pmf = [];
  for (const { w, pmf } of parts) pmf.forEach((p, d) => add(out, d, w * p));
  return out.length ? out : [1];
}

/**
 * The player's swings per round over a long fight: the energy pool gains `maxEnergy` each ENERGY round and keeps the rest
 * in combat (playerTicks.ts energyRegen), `swingCount` spends it. Returns the share of rounds with each swing count.
 */
export function playerSwingShares(cost: number, maxEnergy = MAX_ENERGY, rounds = 600): Map<number, number> {
  const seen = new Map<number, number>();
  let pool = 0;
  for (let i = 0; i < rounds; i++) {
    pool += maxEnergy;
    const n = swingCount(pool, cost);
    pool -= n * cost;
    seen.set(n, (seen.get(n) ?? 0) + 1);
  }
  for (const [n, c] of seen) seen.set(n, c / rounds);
  return seen;
}

/** The player's damage per round: the swing count's shares, each a sum of independent swings. */
export function playerRoundPmf(att: FighterStruct, def: FighterStruct, type: AttackType, maxEnergy = MAX_ENERGY): Pmf {
  const one = swingPmf(att, def, type).pmf;
  const powers: Pmf[] = [[1]];
  for (let n = 1; n <= MAX_SWINGS; n++) powers.push(convolve(powers[n - 1], one));
  return mix([...playerSwingShares(att.energyCost, maxEnergy)].map(([n, w]) => ({ w, pmf: powers[n] })));
}

/** The monster's round as `resolveMonsterRound` plays it with no on-hit spells. */
export interface MonsterRound {
  pmf: Pmf;
  /** Chance per round that an iteration lands on a spell slot (D8: dealt 0 here). */
  unmodelledSpellShare: number;
  meanSwings: number;
}

// cap: internal fight-estimate loop bound
const MAX_COMBAT_ITERATIONS = 6; // autocombat.ts

/**
 * The monster's damage per round. `attackers[slot]` = `buildMonsterFighter(instance, template, slot)`; `defender` =
 * `buildMonsterSwingDefender(player, template, ...)`. The leftover energy carries into the next round (F-077), so the round
 * is mixed over the leftover's long-run shares.
 */
export function monsterRoundPmf(template: MonsterTemplate, attackers: readonly FighterStruct[], defender: FighterStruct, maxEnergy = template.maxEnergy): MonsterRound {
  const swing = attackers.map((a) => swingPmf(a, defender, AttackType.Normal).pmf);
  const thresholds = template.actionThresholds;
  // pickActionSlot: GENRDN(0,100) = roll(0, 99) over the cumulative table; no threshold above the roll keeps the previous slot.
  const pick = (prev: number): Map<number, number> => {
    const m = new Map<number, number>();
    if (thresholds.length === 0) return m.set(prev, 1);
    for (let roll = 0; roll <= 99; roll++) {
      const i = thresholds.findIndex((t) => roll < t);
      const s = i === -1 ? prev : i;
      m.set(s, (m.get(s) ?? 0) + 0.01);
    }
    return m;
  };
  const cost = (slot: number) => attackers[Math.min(slot, attackers.length - 1)].energyCost;
  // playerTicks.ts `_ENERGY_UPDATE_MONSTER`: below max adds max, above max is cut to max.
  const refill = (left: number) => (left < maxEnergy ? left + maxEnergy : maxEnergy);

  type State = { p: number; energy: number; prev: number; pmf: Pmf; swings: number };
  /** Folds states with the same (energy, previous slot) into one: the damage pmf mixed by weight, `swings` the weighted mean.
   *  Exact (what follows reads only energy and prev); without it a 5-slot monster branches 5^6 ways a round. */
  const merge = (list: State[]): State[] => {
    const by = new Map<string, State>();
    for (const st of list) {
      const k = `${st.energy}:${st.prev}`;
      const m = by.get(k);
      if (!m) { by.set(k, { ...st, pmf: st.pmf.map((x) => x * st.p), swings: st.swings * st.p }); continue; }
      m.p += st.p;
      m.swings += st.swings * st.p;
      st.pmf.forEach((x, d) => add(m.pmf, d, x * st.p));
    }
    return [...by.values()].map((m) => ({ ...m, pmf: m.p > 0 ? m.pmf.map((x) => x / m.p) : m.pmf, swings: m.p > 0 ? m.swings / m.p : 0 }));
  };

  /** One round from a starting energy: distribution over (damage, leftover). */
  const round = (energy0: number, withPmf = true) => {
    let states: State[] = [{ p: 1, energy: energy0, prev: 0, pmf: [1] as Pmf, swings: 0 }];
    const done: State[] = [];
    let spell = 0;
    for (let i = 0; i < MAX_COMBAT_ITERATIONS && states.length; i++) {
      const next: State[] = [];
      for (const st of states) {
        for (const [picked, w] of pick(st.prev)) {
          const p = st.p * w;
          let slot = picked;
          const type = template.actionTypes[slot] ?? 1;
          if (type === 2) { spell += p; next.push({ ...st, p, prev: slot }); continue; } // D8: the cast is not modelled (SYS-platform-beta/monster-level-rework part 2)
          if (type === 3) {
            // `_MONSTER_ROB_USER` stub: slot 0 swings when it is an attack; otherwise the picked slot stays the previous one
            if ((template.actionTypes[0] ?? 1) !== 1) { next.push({ ...st, p, prev: slot }); continue; }
            slot = 0;
          } else if (type !== 1) { next.push({ ...st, p, prev: slot }); continue; }
          const c = cost(slot);
          if (st.energy < c) { done.push({ ...st, p, prev: slot }); continue; } // F-154: drawn, not applied, the round ends
          const after = { p, energy: st.energy - c, prev: slot, pmf: withPmf ? convolve(st.pmf, swing[Math.min(slot, swing.length - 1)]) : st.pmf, swings: st.swings + 1 };
          if (after.energy < c) done.push(after); else next.push(after);
        }
      }
      states = merge(next);
    }
    return { done: merge([...done, ...states]), spell };
  };

  // Long-run leftover shares: step the leftover from a fresh monster (energy 0 before its first refill) and average the
  // steps after a burn-in. The chain can cycle (666 of 1000 swings 1,2,1,2), so the share is the cycle's average, not a
  // fixed point: 420 = lcm(1..7) steps averages every cycle of length up to 7 exactly.
  const step = new Map<number, Map<number, number>>();
  const stepOf = (left: number): Map<number, number> => {
    let m = step.get(left);
    if (!m) {
      m = new Map();
      for (const st of round(refill(left), false).done) m.set(st.energy, (m.get(st.energy) ?? 0) + st.p);
      step.set(left, m);
    }
    return m;
  };
  let dist = new Map<number, number>([[0, 1]]);
  const leftovers = new Map<number, number>();
  const BURN_IN = 60;
  const AVERAGE = 420;
  for (let k = 0; k < BURN_IN + AVERAGE; k++) {
    const nextDist = new Map<number, number>();
    for (const [left, w] of dist) for (const [to, p] of stepOf(left)) nextDist.set(to, (nextDist.get(to) ?? 0) + w * p);
    dist = nextDist;
    if (k >= BURN_IN - 1 && k < BURN_IN + AVERAGE - 1) for (const [left, w] of dist) leftovers.set(left, (leftovers.get(left) ?? 0) + w / AVERAGE);
  }
  const parts: { w: number; pmf: Pmf }[] = [];
  let spell = 0;
  let swings = 0;
  for (const [left, w] of leftovers) {
    const r = round(refill(left));
    spell += w * r.spell;
    for (const st of r.done) { parts.push({ w: w * st.p, pmf: st.pmf }); swings += w * st.p * st.swings; }
  }
  return { pmf: mix(parts), unmodelledSpellShare: spell, meanSwings: swings };
}

/** P(the running total of independent rounds reaches `hp` by round r), r = 1..maxRounds. */
export function roundsToReach(round: Pmf, hp: number, maxRounds: number): number[] {
  const by: number[] = [];
  // dist[d] = P(total = d and still below hp)
  let dist: Pmf = [1];
  let reached = 0;
  for (let r = 1; r <= maxRounds; r++) {
    const next: Pmf = new Array(hp).fill(0);
    for (let d = 0; d < dist.length; d++) {
      if (dist[d] === 0) continue;
      for (let x = 0; x < round.length; x++) {
        const p = dist[d] * round[x];
        if (p === 0) continue;
        if (d + x >= hp) reached += p; else next[d + x] += p;
      }
    }
    dist = next;
    by.push(reached);
  }
  return by;
}

export interface FightOdds {
  /** Chance the player kills the monster before it brings the player to 0 HP (each round's order by the 60/40 coin). */
  win: number;
  /** Mean rounds to kill (RTK) and to be downed (RTD), capped at `maxRounds`. */
  roundsToKill: number;
  roundsToDown: number;
  /** Mean damage per round, out and in; `inShare` = in / the player's max HP (the danger basis, P8). */
  damageOut: number;
  damageIn: number;
  inShare: number;
  /** Chance neither side is down by `maxRounds` (a stalemate; counted as not a win). */
  unresolved: number;
}

/**
 * Each ENERGY round's order is a coin: `background_energy` draws `genrdn(0,100) < PLRFIRST` (60), the players' autocombat
 * first on a hit, else the monsters' (background_energy; engine combat/autocombat.ts createCombatSubsystem, F-074(b)).
 */
export const PLAYER_FIRST_SHARE = 0.6;

/**
 * The fight: rounds to kill K and rounds to be downed D are independent (each side's draws are its own). A round where both
 * would land is decided by that round's order coin, so P(win) = sum_r P(K = r) * (P(D > r) + 0.6 * P(D = r)).
 * Not MME's RTD²/(RTK²+RTD²) (D3): the exact odds of the two round distributions.
 */
export function fightOdds(out: Pmf, inn: Pmf, monsterHp: number, playerHp: number, maxRounds = 120): FightOdds {
  const kBy = roundsToReach(out, monsterHp, maxRounds);
  const dBy = roundsToReach(inn, playerHp, maxRounds);
  let win = 0;
  let prevK = 0;
  for (let r = 1; r <= maxRounds; r++) {
    const pK = kBy[r - 1] - prevK;
    prevK = kBy[r - 1];
    const downBefore = r >= 2 ? dBy[r - 2] : 0;
    const downNow = dBy[r - 1] - downBefore;
    win += pK * (1 - dBy[r - 1] + PLAYER_FIRST_SHARE * downNow);
  }
  const meanRounds = (by: number[]) => by.reduce((a, _, i) => a + (1 - (i ? by[i - 1] : 0)), 0);
  const damageIn = meanOf(inn);
  return {
    win,
    roundsToKill: meanRounds(kBy),
    roundsToDown: meanRounds(dBy),
    damageOut: meanOf(out),
    damageIn,
    inShare: playerHp > 0 ? damageIn / playerHp : Infinity,
    unresolved: Math.max(0, (1 - kBy[maxRounds - 1]) * (1 - dBy[maxRounds - 1])),
  };
}

/** One player against one monster template: the fighters as the autocombat round builds them, then the fight's odds. */
export interface FightEstimate extends FightOdds {
  attackType: AttackType;
  /** The player's and the monster's slot-0 fighters, for the page and the hand-worked test. */
  player: FighterStruct;
  monster: FighterStruct;
  /** The player's swing against the monster's defence, and the monster's slot-0 swing against the player. */
  swingOut: SwingOdds;
  swingIn: SwingOdds;
  monsterSwingsPerRound: number;
  unmodelledSpellShare: number;
}

/**
 * The glue: autocombat.ts's round (`createCombatSubsystem` player pass, :930-965) builds the player fighter from
 * `userAbilityMap(.., true)` and `heldDynamicMap`, the monster defender from slot 0 with the player's alignment class, and
 * `resolveMonsterRound` the attackers per slot against `buildMonsterSwingDefender`. A fresh instance from `spawnMonster`
 * (its draws are the loot's only; the seed is fixed). No light level (a lit room), no off-guard, no party rank.
 */
export function estimateFight(player: Player, template: MonsterTemplate, data: GameData, maxRounds = 120): FightEstimate {
  const race = data.races.get(player.raceId);
  const cls = data.classes.get(player.classId);
  if (!race || !cls) throw new Error(`estimateFight: race ${player.raceId} / class ${player.classId} not in the data`);
  const weapon = player.weapon ? (data.items.get(player.weapon.templateId) ?? null) : null;
  const abilities = userAbilityMap(player, race, cls, data, true);
  const att = buildPlayerFighter(player, weapon, cls.combatMultiplier, cls, abilities, {
    slotValues: heldDynamicMap(player, data),
    items: data.items,
    partyRank: player.partyRank,
  });
  const type = effectiveAttackType(player, cls, weapon, abilities);
  const inst = spawnMonster(template, player.room, mulberry32(0));
  const monsterDef = buildMonsterFighter(inst, template, 0, {
    items: data.items,
    spells: data.spells,
    attackerAlignClass: playerAlignmentClass(player.evilPoints),
  });
  const attackers = template.accuracy.map((_, slot) => buildMonsterFighter(inst, template, slot, { items: data.items, spells: data.spells }));
  const playerDef = buildMonsterSwingDefender(player, template, data, undefined);
  const out = playerRoundPmf(att, monsterDef, type, player.maxEnergy || MAX_ENERGY);
  const mr = monsterRoundPmf(template, attackers, playerDef, inst.maxEnergy ?? template.maxEnergy);
  return {
    ...fightOdds(out, mr.pmf, inst.maxHp ?? template.maxHp, player.maxHp, maxRounds),
    attackType: type,
    player: att,
    monster: attackers[0],
    swingOut: swingPmf(att, monsterDef, type).odds,
    swingIn: swingPmf(attackers[0], playerDef, AttackType.Normal).odds,
    monsterSwingsPerRound: mr.meanSwings,
    unmodelledSpellShare: mr.unmodelledSpellShare,
  };
}
