/** A monster's autocombat round: its gates, its choice of action slot, the defender it swings at and the round itself. Moved whole from combat/autocombat.ts (SYS-platform-beta/file-splits); that file's header holds the sources. */
import { downAtMonsterStrike } from "../smashDown.js";
import { DEFAULT_DEATH_THRESHOLD, AttackResult, AttackType } from "../../types/common.js";
import type { AttackResultData, FighterStruct, Player } from "../../types/player.js";
import type { GameData, MonsterTemplate } from "../../types/templates.js";
import { roomKey } from "../../types/templates.js";
import type { MonsterInstance } from "../../types/world.js";
import type { RoomCoords } from "../../types/common.js";
import { checkMonsterConfusion } from "../../world/monsterConfusion.js";
import type { MonsterAbilityData } from "../fighter.js";
import { buildMonsterFighter, buildPlayerFighter, monsterAlignmentClass, monsterHasAbility } from "../fighter.js";
import type { Rng, RoundResult } from "../resolve.js";
import { genrnd, resolveAttack } from "../resolve.js";
import { heldDynamicMap, userAbilityMap } from "../../player/stats.js";
import { playerDamageShield } from "../damageShield.js";
import { knockOutIfDowned } from "../../player/knockOut.js";
import type { MonsterHitSpellOptions, MonsterHitSpellOutcome } from "../monsterHitSpell.js";
import { castMonsterBetweenRounds, castMonsterHitSpell, castMonsterSlotSpell } from "../monsterHitSpell.js";

// DLL _ATTACK_MONSTER_USER: single loop (max 6 iterations) handles both
// action slot selection AND multi-swing attacks. Each iteration: pick a slot,
// if type 1 (physical) execute the attack and subtract energy. Non-type-1
// slots (spell=2, rob=3) waste an iteration. Energy depletion stops the loop.
const MAX_COMBAT_ITERATIONS = 6;

/** `_ATTACK_MONSTER_USER`'s switch on the template alignment (+0xa9) for a victim below 1 HP. */
export function attacksDowned(template: Pick<MonsterTemplate, "alignment" | "group">, victim: Pick<Player, "evilPoints">): boolean {
  if (![1, 2, 4, 5, 6].includes(template.alignment)) return false;
  return !(template.group === 5 && victim.evilPoints < 80);
}

export function pickActionSlot(template: MonsterTemplate, rng: Rng, previous = 0): number {
  if (template.actionThresholds.length === 0) return previous;
  // DLL _ATTACK_MONSTER_USER: GENRDN(0,100) = [0,99] over the cumulative table (IS-2). A roll no threshold exceeds
  // keeps the previous swing's slot (0 at first): attack_monster_user (mamba 701, night hag 269).
  const roll = rng.roll(0, 99);
  for (let i = 0; i < template.actionThresholds.length; i++) {
    if (roll < template.actionThresholds[i]) {
      return i;
    }
  }
  return previous;
}

/**
 * The defending player of a monster swing. `_ATTACK_MONSTER_USER` builds it under type 5
 *  with the MONSTER's alignment class as `_MOVE_PLAYER_TO_FIGHTER`'s opponent arg
 * ((template), — so a player's ability-24 arms count against a good
 * or evil monster), over the same ability sources and worn items as the attacker build (bonus AC
 * 9, word 0x118 = ability 104, DR ability 99, natural armour). Shared by the round loop and the
 * departure free attack; driven byte-exact by combat/monsterSwing.drivenTrace.test.ts.
 */
export function buildMonsterSwingDefender(
  player: Player,
  monsterTemplate: MonsterTemplate,
  gameData: GameData,
  lightLevel: number | undefined,
): FighterStruct {
  const cls = gameData.classes.get(player.classId);
  const race = gameData.races.get(player.raceId);
  const weapon = player.weapon ? (gameData.items.get(player.weapon.templateId) ?? null) : null;
  return buildPlayerFighter(
    player,
    weapon,
    cls?.combatMultiplier ?? 1,
    cls ?? null,
    race && cls ? userAbilityMap(player, race, cls, gameData, true) : undefined,
    {
      slotValues: heldDynamicMap(player, gameData),
      attackType: AttackType.Normal,
      opponentAlignClass: monsterAlignmentClass(monsterTemplate.alignment),
      items: gameData.items,
      lightLevel,
      partyRank: player.partyRank, // player+0x69e, set by commands/party.ts
    },
  );
}

/** `_ATTACK_MONSTER_USER`'s first gate: no round while the energy is below the instance maximum (a second visit
 *  this pass). Every call past it tells, a miss included (monster-pass-drop-real.json, SYS-spells/resist-line-attack-tell-gate). */
export function monsterHasRoundEnergy(monster: Pick<MonsterInstance, "energy" | "maxEnergy">, template: Pick<MonsterTemplate, "maxEnergy">): boolean {
  return monster.energy >= (monster.maxEnergy ?? template.maxEnergy);
}

/**
 * `_ATTACK_MONSTER_USER`'s last two gates (attack_monster_user), after the victim is found in the
 * monster's room: a monster with ability 0x3c (`_MONSTER_HAS_ABILITY`: a fear spell in an active slot, the template, an item) does not
 * attack, with no draw; then `_CHECK_MONSTER_CONFUSION` (world/monsterConfusion.ts: one GENRDN(0,100), the room line). True = no round:
 * no engage bit, no swings, no lock. Driven: monster-cast/attack-audit.json conf-* / fear-* (SYS-monster-ai/confusion).
 */
export function monsterAttackHeld(
  monster: MonsterInstance,
  template: MonsterTemplate,
  gameData: GameData,
  rng: Rng,
  send: (coords: RoomCoords, text: string) => void,
): boolean {
  if (monsterHasAbility(ABILITY_FEAR, monster, template, { spells: gameData.spells, items: gameData.items })) return true;
  return checkMonsterConfusion(monster, template, gameData, rng, send);
}
const ABILITY_FEAR = 0x3c;

/**
 * `attack_monster_user` once its gates pass, before the swing loop: the victim stops sneaking, resting and
 * meditating, unconditionally (SYS-melee-combat/monster-round-rest-clear; nothing in the round reads either flag).
 */
export function monsterEngagesVictim(victim: Player): void {
  victim.sneaking = false;
  victim.resting = false;
  victim.meditating = false;
}

/**
 * The rest of what one monster round leaves of its victim, after the swings (`attack_monster_user`, driven: knock_out_monster.json
 * combat/knockOutClears.drivenTrace.test.ts): one who went from above 0 to 0 or below is knocked out (`knock_out_user`: the queued move, the drag bit and slot, resting, meditating;..3950). True = knocked out.
 */
export function settleMonsterBlow(victim: Player, wasUp: boolean, deathThreshold: number): boolean {
  return knockOutIfDowned(victim, wasUp, deathThreshold);
}

export function resolveMonsterRound(
  monster: MonsterInstance,
  template: MonsterTemplate,
  defender: FighterStruct,
  rng: Rng,
  /** Item/spell tables for the monster's item- and spell-sourced abilities (F-139/F-141). */
  abilityData: MonsterAbilityData = {},
  /**
   * F-156: the swung-at player and the tables the on-hit spell needs. Omitted = hit spells do not fire
   * (callers with no live player state — the pure round tests).
   */
  hitSpell?: {
    player: Player;
    gameData: GameData;
    occupants?: Player[];
    /** `_MOVE_PLAYER_TO_FIGHTER` runs before every swing: earlier damage and casts show in it. */
    rebuildDefender?: (victim: Player) => FighterStruct;
    /** `_CHECK_KILL_USER`'s threshold (:004e); default the engine's. */
    deathThreshold?: number;
    /** A dispelled slot's passed 151 recast, cast inline (monsterHitSpell.ts `recast`). */
    recast?: (player: Player, spellId: number) => void;
    /** A cast's Summon Creature ability (12): `generate_monster` into the caster's room (monsterHitSpell.ts). */
    summon?: MonsterHitSpellOptions["summon"];
    /** A single-target cast's ability 148: the text block run over the victim (monsterHitSpell.ts `runTextBlock`). */
    runTextBlock?: MonsterHitSpellOptions["runTextBlock"];
    textBlockLive?: MonsterHitSpellOptions["textBlockLive"];
    /**
     * F-290 (SYS-monster-spellcasting/script-kill-continues): a text block's `check_kill_user` killed the victim inside a cast. The DLL
     * runs the death pipeline inline and the round goes on over what it left (`monster_cast` returns 1). Called with
     * the round so far (the victim's HP is already net of its damage): tell it, run the pipeline, and return the victim the round
     * continues over (the same player after a respawn, a cleared stand-in after a deletion; nothing = the same object). The result's
     * `attacks` / `totalDamage` then hold only what came after. Absent = the round ends at the kill (no-finding: the pure tests).
     */
    onScriptKill?: (segment: RoundResult) => Player | void;
  },
): RoundResult {
  let attacks: AttackResultData[] = [];
  let totalDamage = 0;
  let lateRose = false; // F-239: a striker that got up on a strike the energy test then dropped
  let scriptKills = 0;
  let victimNow: Player | undefined = hitSpell?.player;
  /** The result's script-kill fields: the victim the round ended over (RoundResult.victim). */
  const killed = (): Pick<RoundResult, "scriptKills" | "victim"> => (scriptKills > 0 ? { scriptKills, victim: victimNow } : {});
  /** The kill hook handed to a cast (monsterHitSpell.ts `scriptKill`); `attach` builds the cast's entry or returns undefined when the swing's entry already holds it. */
  const killHook = (attach: (partial: MonsterHitSpellOutcome) => AttackResultData | undefined): MonsterHitSpellOptions["scriptKill"] => {
    if (!hitSpell?.onScriptKill) return undefined;
    return (partial) => {
      const entry = attach(partial);
      if (entry) attacks.push(entry);
      totalDamage += partial.damage;
      const segment: RoundResult = { attacks, totalDamage };
      attacks = [];
      totalDamage = 0;
      scriptKills++;
      const before = hitSpell!.player;
      const next = hitSpell!.onScriptKill!(segment) ?? before;
      // The occupants are the monster's room's players now: the victim is wherever the pipeline put him.
      const occupants = (hitSpell!.occupants ?? [before]).map((q) => (q === before ? next : q)).filter((q) => roomKey(q.room) === roomKey(monster.room));
      victimNow = next;
      hitSpell = { ...hitSpell!, player: next, occupants };
      return next;
    };
  };
  let energy = monster.energy;
  // no round while the energy (+0x16) is below the instance's max (+0x112, the template's at spawn).
  // `_ENERGY_UPDATE_MONSTER` leaves it at max or above before every round, so only a driven call reaches this.
  if (energy < (monster.maxEnergy ?? template.maxEnergy)) return { attacks, totalDamage };
  const unmodelledCasts: number[] = [];
  const onUnmodelled = (id: number) => void unmodelledCasts.push(id);
  //  after a swing: HP below 1 now and above 0 when the iteration began (local_38), a
  // kill included, prints after the swing and its on-hit spell. The casts' own damage
  // tails print theirs too (`MonsterHitSpellOutcome.knockedDown`), so one swing can print two.
  let conscious = false;
  // The same test clears the monster's lock (+0x1a = 0), before the closing 63A5's group-5 gate reads it
  // (live: harness/lockDesk.oracle.test.ts, the guard's knock-down).
  const markDown = (entry: AttackResultData): void => {
    if (!hitSpell || !conscious || hitSpell.player.hp - totalDamage >= 1) return;
    entry.knockedDown = true;
    monster.aggroTarget = null;
  };

  let slot = 0;
  for (let i = 0; i < MAX_COMBAT_ITERATIONS; i++) {
    conscious = hitSpell ? hitSpell.player.hp - totalDamage > 0 : false;
    slot = pickActionSlot(template, rng, slot);
    const type = template.actionTypes[slot] ?? 1;
    if (type === 2 && hitSpell) {
      // `_ATTACK_MONSTER_USER` : a spell slot is `_MONSTER_CAST(slot)`. Nonzero = the iteration
      // is spent (2 = the victim died: the round ends with no morale draw); 0 = slot 0 swings instead when
      // slot 0 is an attack. The cast pays the monster's energy (+0x16) itself. SYS-monster-spellcasting.
      monster.energy = energy;
      const cast = castMonsterSlotSpell(hitSpell.player, hitSpell.gameData, monster, template, slot, rng, {
        hpBefore: hitSpell.player.hp - totalDamage,
        occupants: hitSpell.occupants,
        onUnmodelled,
        recast: hitSpell.recast,
        summon: hitSpell.summon,
        runTextBlock: hitSpell.runTextBlock,
        textBlockLive: hitSpell.textBlockLive,
        scriptKill: killHook((partial) => ({ result: AttackResult.Miss, damage: partial.damage, rawDamage: 0, attackCost: 0, slot, cast: partial })),
      });
      energy = monster.energy;
      if (!cast) continue; // a spell outside the modelled set: SYS-monster-spellcasting/cast-effects
      hurtBystanders(cast, hitSpell.player);
      if (cast.result !== 0) {
        const entry: AttackResultData = { result: AttackResult.Miss, damage: cast.damage, rawDamage: 0, attackCost: 0, slot, cast };
        attacks.push(entry);
        totalDamage += cast.damage;
        if (cast.result === 2) {
          monster.energy = energy;
          return { attacks, totalDamage, ...(unmodelledCasts.length ? { unmodelledCasts } : {}), ...killed() };
        }
        continue;
      }
      if ((template.actionTypes[0] ?? 1) !== 1) continue;
      slot = 0;
    } else if (type === 3) {
      // `_MONSTER_ROB_USER` is a 7-byte stub returning 0: slot 0 swings when it is an attack.
      if ((template.actionTypes[0] ?? 1) !== 1) continue;
      slot = 0;
    } else if (type !== 1) continue;

    // F-239: a SMASH-downed striker counts down per strike, after its fighter is built; still down, it strikes
    // with its own AV / DV penalised; up, the line goes out before the strike.
    const down = downAtMonsterStrike(monster, buildMonsterFighter(monster, template, slot, abilityData));
    const attacker = down.attacker;
    if (hitSpell?.rebuildDefender) {
      // The DLL's HP is already net of this round's damage (it subtracts per swing); the engine's total lands
      // after the loop, so the rebuild sees it lowered for the call (a knock-down mid-round: dodge -1).
      const hp = hitSpell.player.hp;
      hitSpell.player.hp = hp - totalDamage;
      defender = hitSpell.rebuildDefender(hitSpell.player);
      hitSpell.player.hp = hp;
    }

    // F-154: `_ATTACK_MONSTER_USER` calls `_CALCULATE_ATTACK` (all its draws) BEFORE the energy
    // test (unsigned); a swing the remaining energy cannot pay for is zeroed and ends
    // the round unapplied. Only a mixed-cost slot table reaches this — the post-swing stop below
    // catches the uniform-cost case first. Live: fixtures/combat/monster-mixed-cost.json.
    const result = resolveAttack(attacker, defender, AttackType.Normal, rng);
    if (energy < attacker.energyCost) {
      lateRose = down.rose; // the strike is not applied, its getting-up line still went out
      break;
    }
    if (down.rose) result.rose = true;

    result.slot = slot; // narration reads the swing's own slot messages (hit/miss/dodge per slot)
    attacks.push(result);
    totalDamage += result.damage;

    // attack_monster_user: a hit's shields strike back before its hit line and on-hit spell. The monster
    // keeps within its max and is not killed here.
    if (hitSpell && result.damage > 0) {
      const shield = playerDamageShield(hitSpell.player, hitSpell.gameData, rng);
      for (const h of shield) monster.hp = Math.min(monster.hp - h.damage, monster.maxHp ?? template.maxHp);
      if (shield.length) result.playerShield = shield;
    }

    // F-156: `_ATTACK_MONSTER_USER` — after the hit narration, before the kill check, a swing
    // that dealt damage >= 1 fires `attackHitSpell[slot]` (no chance roll). Its draws fall between this
    // swing's `_CALCULATE_ATTACK` draws and the next slot pick, exactly where they are issued here.
    // Its HP damage joins the round's (the DLL subtracts it at once; the engine applies the round's total
    // after the loop, so the cast sees HP net of the damage dealt so far), and a kill inside the cast
    // (`_MONSTER_CAST` returns 2 -> local_33/local_37) ends the round like a melee kill.
    const killsBefore = scriptKills;
    let tail: AttackResultData | undefined;
    if (hitSpell && result.damage >= 1) {
      const spellId = template.attackHitSpell?.[slot] ?? 0;
      if (spellId !== 0) {
        const outcome = castMonsterHitSpell(hitSpell.player, hitSpell.gameData, spellId, rng, {
          caster: monster,
          hpBefore: hitSpell.player.hp - totalDamage,
          occupants: hitSpell.occupants,
          castLevelWord: template.minDamage[4] ?? 0, // tmpl+0x13a, what slot -1 hands _MONSTER_CAST_AREA
          onUnmodelled,
          recast: hitSpell.recast,
        summon: hitSpell.summon,
        runTextBlock: hitSpell.runTextBlock,
        textBlockLive: hitSpell.textBlockLive,
        scriptKill: killHook((partial) => { result.hitSpell = partial; return undefined; }),
        });
        if (outcome) {
          hurtBystanders(outcome, hitSpell.player);
          if (scriptKills === killsBefore) result.hitSpell = outcome;
          else {
            // the swing's entry went out with the kill; the rest of the cast is an entry of its own
            tail = { result: AttackResult.Miss, damage: outcome.damage, rawDamage: 0, attackCost: 0, slot, cast: outcome };
            attacks.push(tail);
          }
          totalDamage += outcome.damage;
          if (outcome.killed) {
            monster.energy = energy - attacker.energyCost;
            monster.aggroTarget = null; // the hit spell's kill ends the fight: `+following` cleared (SYS-melee-combat/monster-follow-after-kill)
            return { attacks, totalDamage, ...(unmodelledCasts.length ? { unmodelledCasts } : {}), ...killed() };
          }
        }
      }
    }

    energy -= attacker.energyCost;
    markDown(tail ?? result);

    // after each swing `_CHECK_KILL_USER` (HP < 1 and at or below the death threshold) ends the
    // round at once — no later swing, no between-round cast, no closing draw (local_33 / local_37).
    if (hitSpell) {
      const hp = hitSpell.player.hp - totalDamage;
      if (hp < 1 && hp <= (hitSpell.deathThreshold ?? DEFAULT_DEATH_THRESHOLD)) {
        monster.energy = energy;
        monster.aggroTarget = null; // `check_kill_user`: `+following` cleared, the closing lock roll skipped
        return { attacks, totalDamage, ...(unmodelledCasts.length ? { unmodelledCasts } : {}), ...killed() };
      }
    }

    if (energy < attacker.energyCost) break;
  }

  // the template's between-round spell table, after the action loop (no kill in it).
  if (hitSpell) {
    const cast = castMonsterBetweenRounds(hitSpell.player, hitSpell.gameData, monster, template, rng, {
      hpBefore: hitSpell.player.hp - totalDamage,
      occupants: hitSpell.occupants,
      onUnmodelled,
      recast: hitSpell.recast,
        summon: hitSpell.summon,
        runTextBlock: hitSpell.runTextBlock,
        textBlockLive: hitSpell.textBlockLive,
        scriptKill: killHook((partial) => ({ result: AttackResult.Miss, damage: partial.damage, rawDamage: 0, attackCost: 0, slot: -1, cast: partial })),
    });
    if (cast) {
      hurtBystanders(cast, hitSpell.player);
      const entry: AttackResultData = { result: AttackResult.Miss, damage: cast.damage, rawDamage: 0, attackCost: 0, slot: -1, cast };
      attacks.push(entry);
      totalDamage += cast.damage;
    }
  }

  // F-070: the closing 63A5 `GENRDN(1,100)` (`_ATTACK_MONSTER_USER`), after the slot picks and the
  // between-round cast, on a round with no kill: the caller re-locks the target onto this victim when it is below the
  // template's follow, else clears it unless the alignment is 0/3/4 (`applyRoundLock`). Not for template group 37,
  // nor group 5 while the instance holds a target (+0x1a).
  let lockRoll: number | undefined;
  if (template.group !== 37 && (template.group !== 5 || monster.aggroTarget == null)) lockRoll = genrnd(rng, 1, 100);

  monster.energy = energy;
  return { attacks, totalDamage, ...(unmodelledCasts.length ? { unmodelledCasts } : {}), ...(lockRoll !== undefined ? { lockRoll } : {}), ...(lateRose ? { rose: true } : {}), ...killed() };
}

/** An area cast's damage to the room's other players lands at once (the victim's joins the round's total). */
function hurtBystanders(outcome: MonsterHitSpellOutcome, victim: Player): void {
  for (const h of outcome.area?.hurt ?? []) {
    if (h.player === victim) continue;
    h.player.hp -= h.damage;
    h.player.dirty = true;
  }
}
