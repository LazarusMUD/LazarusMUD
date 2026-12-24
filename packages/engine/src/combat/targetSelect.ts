import type { Player } from "../types/player.js";
import type { MonsterTemplate } from "../types/templates.js";
import { roomKey } from "../types/templates.js";
import type { MonsterInstance } from "../types/world.js";
import type { WorldState } from "../world/state.js";
import { AGGRO_ALIGN_SKIP, monsterCanPerceive } from "./aggro.js";
import { type Rng, genrnd } from "./resolve.js";
import type { GameData } from "../types/templates.js";
import { endEnslavement } from "../world/monsterSpells.js";
import { insideAutocombat } from "../player/autocombat.js";

/**
 * SYS-monster-ai/target-reselect (F-070): which player a monster attacks. There is no per-round re-pick among the
 * players present; the spread over a party comes from three DLL pieces (desk: re-analyst 2026-10-15; live: the
 * 2026-10-15 reselect capture, every one of 64 rat rounds and every scan draw reproduced, harness/reselect.oracle.test.ts):
 *   - the lock (+0x1a, `aggroTarget`): set by the engage draw (3F17) and a damaging swing's draw (48D3) on
 *     roll < instance follow (always for alignments 0/3/4); after each monster round the 63A5 draw re-locks onto the
 *     victim on roll < template follow, else clears it (alignments 0/3/4 keep it);
 *   - the ENERGY-tick monster pass (`selectMonsterVictim`): a locked monster attacks its target with
 *     no roll; an unlocked one scans the room's players in the shuffled online order (combat/onlineOrder.ts);
 *   - the per-player counter +0x6de (`idleAggroCount`, zeroed every MEDIUM tick), which lowers each scan threshold
 *     by 5 per attack already taken.
 */

/** What a visit decides: attack `victim`, or nothing. */
export interface Visit {
  victim?: Player;
  /** An enslaved monster whose owner is fighting it: ends the Enslave. */
  breakEnslave?: boolean;
  /** An enslaved monster whose owner is fighting a user: attacks that user, with no counter bump. */
  petVictim?: Player;
  /** An enslaved monster whose owner is fighting another monster: runs `_ATTACK_MONSTER_MONSTER` on its id. */
  petMonsterVictim?: number;
}

/** +0x120 bit 0: the monster was enslaved by Enslave Creature (castMonsterTarget.ts). */
export const isEnslaved = (m: Pick<MonsterInstance, "flags120">): boolean => ((m.flags120 ?? 0) & 1) !== 0;

/**
 * `_ATTACK_USER_MONSTER`, at the point where the 48D3 draw would run: an enslaved monster draws nothing
 * when the swinger is its owner (the lock names them, `SAMEAS`) the Enslave ends (dirty, +0x114 = 0, `endEnslavement`).
 * Returns whether the draw proceeds (bit 0 clear).
 */
export function swingOnEnslaved(monster: MonsterInstance, player: Player, gd: Pick<GameData, "spells">): boolean {
  if (!isEnslaved(monster)) return true;
  if (monster.aggroTarget === player.id) {
    monster.dirty = true;
    monster.lostTargetCounter = 0;
    endEnslavement(monster, gd);
  }
  return false;
}

/**
 * in the visiting user's room and perceivable (hidden/sneaking needs ability 0x39). The HP test is the
 * engine's, not 3516's (no-finding: a player at or below the death threshold has already been moved to the death room by
 * `_CHECK_KILL_USER` in the DLL; the engine's respawn runs after the tick, so it skips them here; a downed player above
 * the threshold stays a target, as in the DLL).
 */
function eligible(template: MonsterTemplate, p: Player, at: Player, deathThreshold: number): boolean {
  if (roomKey(p.room) !== roomKey(at.room) || p.hp <= deathThreshold) return false;
  // 3516's own leg: a sneaking player (not hidden) who moved this ENERGY interval (0x6e2&0x40) is never a candidate,
  // whatever the monster sees (driven: harness target-select.csv, H-h0s1m1-see1).
  if (!p.hidden && p.sneaking && p.movedSinceTick) return false;
  return monsterCanPerceive(template, p);
}

/**
 * One visit of to `monster`, made while walking the online user `at` (a monster sharing a room with
 * two players is visited twice per pass). Draws the scan rolls; the caller bumps the victim's counter and runs
 * `_ATTACK_MONSTER_USER` (whose energy gate stops a second swing in the same pass).
 */
export function selectMonsterVictim(
  monster: MonsterInstance,
  template: MonsterTemplate,
  at: Player,
  order: readonly Player[],
  getPlayer: (id: number) => Player | undefined,
  rng: Rng,
  deathThreshold: number,
): Visit {
  if (monster.aggroTarget != null) {
    // a lock on a player who is offline or out of the room idles (no scan) and keeps +0x1a; the FAST
    // tick chases or ages it out (world/pursuit.ts, SYS-monster-ai/target-lock-persistence).
    const target = getPlayer(monster.aggroTarget);
    // +0x114 != 0 (the heal / Enslave aggro flag), : the lock's user is protected, not attacked. Each arm
    // needs that user online (`_GET_USER_NUMBER`), not in the room. Group 5: the first other user in mapping order who is
    // eligible and fighting the lock's user (`_IS_COMBATTING_USER`: autocombat entry +0 names them). Not enslaved, alignment
    // outside 0 / 3 / 4: the first other eligible user. Enslaved (the companion): only when the owner is inside autocombat,
    //  reads the owner's entry: a user target (+0) is attacked by the pet, no counter bump; this
    // monster (+2) ends the Enslave (+0x114 kept, so a later visit takes the arm above); another monster (+2) is attacked by the pet
    // (`_ATTACK_MONSTER_MONSTER`, combat/monsterVsMonster.ts, wherever that monster is). No roll in any arm.
    if (monster.lostTargetCounter !== 0) {
      if (!target) return {};
      const others = order.filter((p) => p !== target && eligible(template, p, at, deathThreshold));
      if (template.group === 5) {
        const victim = others.find((p) => p.autocombatPlayer === target.id && insideAutocombat(p));
        return victim ? { victim } : {};
      }
      if (!isEnslaved(monster)) {
        return AGGRO_ALIGN_SKIP.has(template.alignment) || others.length === 0 ? {} : { victim: others[0] };
      }
      if (!insideAutocombat(target)) return {};
      if (target.autocombatPlayer != null) {
        const petVictim = getPlayer(target.autocombatPlayer);
        return petVictim ? { petVictim } : {};
      }
      const fightingIt = target.combatTarget === monster.instanceId || target.autocombatMonster === monster.instanceId;
      if (fightingIt) return { breakEnslave: true };
      const other = target.combatTarget ?? target.autocombatMonster;
      return other != null ? { petMonsterVictim: other } : {};
    }
    if (!target || roomKey(target.room) !== roomKey(monster.room)) return {};
    return eligible(template, target, at, deathThreshold) ? { victim: target } : {};
  }
  if (template.group === 5) {
    // a player fighting this monster is attacked at once; otherwise alignment 6 rolls against a
    // player below 40 evil points, any other alignment against one above 39: GENRDN(0,100) < 100 - 5 x counter.
    for (const p of order) {
      if (!eligible(template, p, at, deathThreshold)) continue;
      if (p.combatTarget === monster.instanceId) return { victim: p };
      if (template.alignment === 6 ? p.evilPoints < 40 : p.evilPoints > 39) {
        if (genrnd(rng, 0, 100) < 100 - 5 * (p.idleAggroCount ?? 0)) return { victim: p };
      }
    }
    return {};
  }
  if (AGGRO_ALIGN_SKIP.has(template.alignment)) return {};
  // each eligible player in mapping order is a candidate; GENRDN(0,100) < 50 - 5 x counter attacks
  // it, else the next; when none passes, the last candidate is attacked. Alignment 6 passes over a player above 39
  // evil points unless that player fights this monster.
  let candidate: Player | undefined;
  for (const p of order) {
    if (!eligible(template, p, at, deathThreshold)) continue;
    if (template.alignment === 6 && p.evilPoints > 39 && p.combatTarget !== monster.instanceId) continue;
    candidate = p;
    if (genrnd(rng, 0, 100) < 50 - 5 * (p.idleAggroCount ?? 0)) return { victim: p };
  }
  return candidate ? { victim: candidate } : {};
}

/**
 * Whether `monster` may attack `player` (client-ui-spec §6.4, the phone strip's Attack button): the branches of
 * `selectMonsterVictim` above, without its rolls, perception or room gates, which decide when, not whether. True
 * when it is locked onto the player, swung at them in the latest ENERGY tick (`swungAt`, +0x126) or is the player's
 * own target; a group-5 monster when the player's evil points are on its side of 40; otherwise any monster outside
 * the never-first alignments 0/3/4, except an alignment-6 monster facing a player above 39 evil points.
 */
export function mayAttack(monster: MonsterInstance, template: MonsterTemplate, player: Player): boolean {
  if (monster.aggroTarget === player.id || monster.swungAt === player.id || player.combatTarget === monster.instanceId) return true;
  if (template.group === 5) return template.alignment === 6 ? player.evilPoints < 40 : player.evilPoints > 39;
  if (AGGRO_ALIGN_SKIP.has(template.alignment)) return false;
  return !(template.alignment === 6 && player.evilPoints > 39);
}

/**
 * the ENERGY-tick monster pass: for each online user in the shuffled mapping, each monster in that
 * user's room (a monster sharing a room with two players is visited twice). Each visit that picks a victim bumps its
 * counter (+0x6de), then hands it to `attack` (`_ATTACK_MONSTER_USER`, whose energy gate stops a second round in the
 * same pass). Driven: every branch of the pass, harness fixtures/driven/target-select (world/targetSelect.drivenTrace.test.ts).
 * `lockLookup` runs at each visit of a locked monster (the CLRPRF of its `get_user_number`, F-312 G-4). `hunt` runs at each visit of
 * an unlocked monster that hunts another (`do_monster_combat`'s `mon->hunting` branch: walk towards it, or in reach swing at it).
 */
export function runMonsterPass(
  world: WorldState,
  templateOf: (id: number) => MonsterTemplate | undefined,
  rng: Rng,
  deathThreshold: number,
  attack: (monster: MonsterInstance, template: MonsterTemplate, victim: Player) => void,
  skip: (monster: MonsterInstance) => boolean = () => false,
  breakEnslave: (monster: MonsterInstance) => void = () => {},
  petAttackMonster: (monster: MonsterInstance, template: MonsterTemplate, victimId: number) => void = () => {},
  lockLookup: () => void = () => {},
  hunt: (monster: MonsterInstance, template: MonsterTemplate) => void = () => {},
): void {
  for (const u of world.playersInOnlineOrder()) {
    for (const monster of world.monstersInRoom(u.room)) {
      if (skip(monster)) continue;
      // A locked monster's first act is `get_user_number(mon->following, 1)`, whose exact match and no-match
      // paths both CLRPRF: a tick cast's leftover resist line is dropped here (F-312 G-4).
      if (monster.aggroTarget != null) lockLookup();
      const template = templateOf(monster.templateId);
      if (!template) continue;
      // (do_monster_combat): after the following-a-player branch, a monster with +0x88 `hunting` set walks to its quarry or swings
      // at it (`hunt`); it never reaches the player-target branches below (SYS-monster-ai/hunting-monster-branch).
      if (monster.aggroTarget == null && (monster.hunting ?? 0) !== 0) {
        hunt(monster, template);
        continue;
      }
      const v = selectMonsterVictim(monster, template, u, world.playersInOnlineOrder(), (id) => world.getPlayer(id), rng, deathThreshold);
      if (v.breakEnslave) breakEnslave(monster);
      if (v.petVictim) attack(monster, template, v.petVictim);
      if (v.petMonsterVictim != null) petAttackMonster(monster, template, v.petMonsterVictim);
      if (!v.victim) continue;
      v.victim.idleAggroCount = (v.victim.idleAggroCount ?? 0) + 1;
      attack(monster, template, v.victim);
    }
  }
}

/**
 * 3F17, drawn by the engage command after *Combat Engaged*: the same test as 48D3. Group 0x25
 * short-circuits before the draw (`field_124 != 0x25` is tested first), so it draws nothing.
 */
export function drawEngageLock(template: MonsterTemplate, monster: MonsterInstance, player: Player, rng: Rng): void {
  if (isEnslaved(monster)) return; // `field_120 & 1` is tested first: no draw, no lock
  if (template.group === 0x25) return;
  applySwingLock(template, monster, player, genrnd(rng, 1, 100));
}

/** 48D3: roll < instance follow, or alignment 0/3/4, locks the swinger (group 5: only when free). */
export function applySwingLock(template: MonsterTemplate, monster: MonsterInstance, player: Player, roll: number): void {
  const pass = roll < (monster.follow ?? 0) || AGGRO_ALIGN_SKIP.has(template.alignment);
  if (!pass || (template.group === 5 && monster.aggroTarget != null)) return;
  monster.aggroTarget = player.id;
  monster.lostTargetCounter = 0; // field_114 = 0
  monster.dirty = true;
}

/**
 * Who the closing 63A5 lock (`applyRoundLock`) names after a round: the record the round ended over. The DLL copies the survivor's NAME into the
 * monster's lock (`strcpy(mon->following, plr->firstname)`), so a round that ended over a character the death pipeline DELETED
 * (`clear_player` zeroed the name: a text block's inline kill, F-290, or a between-round cast that killed a last-life victim) locks nobody.
 * `isLive`: the record still stands in the game (production: it is the world's player; its pipeline has run by now).
 * SYS-monster-spellcasting/script-kill-continues-lives.
 */
export function lockTargetAfterRound(round: { victim?: Player }, victim: Player, isLive: (p: Player) => boolean): Player | null {
  const survivor = round.victim ?? victim;
  return isLive(survivor) ? survivor : null;
}

/**
 * 63A5: below the TEMPLATE's follow (+0x6a) the monster locks onto the player it just fought
 * otherwise a monster outside alignments 0/3/4 drops its lock, so the next pass scans the room again.
 */
export function applyRoundLock(template: MonsterTemplate, monster: MonsterInstance, victim: Pick<Player, "id"> | null, lockRoll: number | undefined): void {
  if (lockRoll === undefined) return;
  if (lockRoll < template.follow) {
    monster.aggroTarget = victim ? victim.id : null;
    monster.lostTargetCounter = 0;
  } else if (!AGGRO_ALIGN_SKIP.has(template.alignment)) {
    monster.aggroTarget = null;
  }
  monster.dirty = true;
}
