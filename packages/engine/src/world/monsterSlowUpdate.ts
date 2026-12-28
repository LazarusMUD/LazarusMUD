import type { Subsystem } from "../loop.js";
import type { MonsterInstance } from "../types/world.js";
import type { WorldState } from "./state.js";

/**
 * Monster SLOW-tick HP update — DLL `_SLOW_UPDATE_MONSTER` (intent-sweep #2 regen,
 * #7 poison). Every 30 s SLOW tick, for each monster:
 *   1. **poison/DOT first** — if `poisonDamage > 0`: `hp -= poisonDamage` (flat).
 *   2. **regen second** — if `hp < maxHp`: `hp += hpRegen`, capped at `maxHp`.
 * The two stack in one tick; there is **no HP test inside the slow update**: a monster at 0 HP or below is
 * poisoned and healed like any other. One left at exactly 0 (the medium reap takes only `hp < 0`, F-084
 * `world/monsterDeath.ts`) climbs back and can be fought again; one below 0 is healed too when this pass meets it first.
 * Driven: attack-user-monster-slow.json su-hp* (`world/monsterSlowUpdate.drivenTrace.test.ts`).
 *
 * Source-Confidence **Confirmed** (both halves read straight from the DLL —
 * `_SLOW_UPDATE_MONSTER` @)
 *   `if (0 < poison[0x14]) hp[0x18] -= poison[0x14];  // flat, dirty`
 *   `if (hp < maxHp[0x104]) { hp += hpRegen[0x128]; if (hp>maxHp) hp=maxHp; }`
 * REGEN amount is oracle byte-exact (2026-06-30): a DB-armed dummy (#193, HPRegen 4)
 * rose 35→39→43→47→51→55, +4/tick, capping at maxHp (probe `_regendummy.probe.ts`;
 * `monsterSlowUpdate.test` "F-054 AMOUNT").
 * POISON amount is ALSO oracle byte-exact (2026-07-24) — flat per-tick, **NO
 * duration/decay**: a beggar carrying poison 30 fell 500 -> 470 -> 440 -> 410 -> 380
 * -> 350, five exact -30 ticks (fixture `harness/fixtures/poison/beggar-createspell-decay.json`,
 * probe `_poisontick.probe.ts`). The DLL never auto-decrements field 0x14; it is only
 * WRITTEN by spell effect id 19 ("Poison") in : `target[0x14] += potency`
 * — it ACCUMULATES per application and persists until the monster dies or is cured.
 *
 * The poison SOURCE (corrected 2026-07-24 — the old note here blamed "weapon ability
 * 135", which is actually the minimum-level ability (label) and is simply why the L1 instrument
 * was refused the poisoned shuriken): is the SELF-TARGET branch of the
 * monster spell dispatcher, selected by the SPELL's target field 0xc8
 * being 1/2/4 (0/8 -> `_MONSTER_CAST` at a user, else `_MONSTER_CAST_AREA`). So a
 * monster's poison can only come from a self-targeted poison spell fired on spawn
 * (`template.CreateSpellNumber` 0x19d), on death (0x1a9), or from its per-swing spell
 * slot table (0x1ab/0x1b5/0x1ba). A player's spell is the other source: `_CAST_MONSTER_TARGET`'s
 * ability-19 handler (commands/castMonsterTarget.ts, e.g. poison bolt's 151 chain into 1366
 * poison bite), mapped onto `poisonDamage` by quests/host.ts. Spawn still starts it at 0.
 *
 * **The per-tick amount is PER-SPELL, not a constant** (the 30 above is spell 704's
 * number — min=max 30, chosen because it reads flat). applies
 * `spell.abilities[19].value` when non-zero, else the rolled magnitude
 * `GENRDN(0,(max-min)+1) + min` with the level-scaled increment terms (0xed/0xee,
 * 0xf1/0xf2) applied against the caller's potency arg — 1 for spawn/death casts,
 * `SpellCastLvl` (0x1ba) for the per-swing slot. Across the 26 effect-19 spells the
 * range is 1/tick (spell 331) to 30-80/tick (spell 820).
 *
 * **And a poisoned PLAYER is a different mechanic entirely — not this one.** A monster
 * poisoning a user (spell target 0/8) goes `_MONSTER_CAST` -> `_MONSTER_ADD_CAST_SPELL_TO_USER`,
 * which files the spell into the player's 10-slot ACTIVE-SPELL table (id 0x40+i*2,
 * magnitude 0x68+i*2, duration 0x54+i*2) with refresh-if-stronger / no-stack semantics
 * (a weaker re-application returns -2 and does nothing). That is duration-BOUNDED —
 * every monster-attack poison spell carries dur 60-200 — unlike the monster's flat,
 * permanent, accumulating 0x14. Player-side poison is UNVERIFIED and unmodelled here (F-087).
 *
 * The poison-immunity ability (label) is monster ability **id 21**, confirmed in-game: the practice
 * dummy's sysop-debug `look` lists it, and it procs the poisoned line
 *  yet loses no HP. Effect table (spell ids are 0-based against the
 * DLL 1168 name table): 19=Poison, 20=Cure Poison, 21=Immunity. NB **item** ability
 * ids are 1-based against that same table (135 = the minimum-level label, 43='One Time
 * Cast', 42='Link to Spell') — do not read the two enums the same way.
 * See findings.ts F-054 / F-083 / F-084 and DLL notes in reverse-engineering.md.
 *
 * Deterministic (no RNG/clock) — the loop's tick cadence drives it.
 */
export function slowUpdateMonster(m: MonsterInstance): void {
  // +0x12a = 0xffff before the HP legs, on the first visit of each SLOW pass: the wander leg's
  // the same-direction-again refusal compares with the direction moved since (world/wander.ts).
  m.previousDirection = null;
  let hp = m.hp;
  if (m.poisonDamage > 0) hp -= m.poisonDamage; // DLL: hp(0x18) -= poison(0x14)
  if (hp < m.maxHp) {
    hp += m.hpRegen; // DLL: hp(0x18) += hpRegen(0x128)
    if (hp > m.maxHp) hp = m.maxHp; // cap at maxHp(0x104)
  }
  if (hp !== m.hp) {
    m.hp = hp;
    m.dirty = true; // DLL byte 0x135 — needs DB save
  }
}

/**
 * The pass number (`slowmoncycle`, DS) and the pass each monster was last updated in (`lastupd`, +0x136): one slow update a
 * pass, whether the pass or an attack brings it.
 * - Both start at 0, so a monster made before the first pass gets no early update.
 * - The number is not saved: the original's restarts at 0 while a restored monster keeps its old one, so the two differ and its first
 *   attack updates it. `restored` says so. no-finding: a restored record that holds 0 (made and saved before that run's first pass) or
 *   happens to equal the new count is skipped once there, an artefact of the restart; ours is updated.
 * - The original counts in 32 bits (a `long`), one every 30 s, and only tests for a difference: it never wraps in a run, nor does ours.
 */
export class MonsterSlowPass {
  private pass = 0;
  private readonly last = new WeakMap<MonsterInstance, number>();

  /** `slow_update_monsters`: a new pass begins. */
  next(): void { this.pass++; }

  /** A monster read back from the store. */
  restored(m: MonsterInstance): void { this.last.set(m, -1); }

  /** `slow_update_monster` with its guard: the pass calls it, and `attack_user_monster` on its target. */
  update(m: MonsterInstance): void {
    if ((this.last.get(m) ?? 0) === this.pass) return;
    this.last.set(m, this.pass);
    slowUpdateMonster(m);
  }
}

/** The 30 s SLOW pass over every monster. */
export function createMonsterSlowUpdateSubsystem(world: WorldState): Subsystem {
  return {
    name: "monsterSlowUpdate",
    cadence: 30,
    update() {
      world.monsterSlowPass.next();
      for (const m of world.allMonsters()) world.monsterSlowPass.update(m);
    },
  };
}
