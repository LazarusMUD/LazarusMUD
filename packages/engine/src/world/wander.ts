import { checkMonsterConfusion } from "./monsterConfusion.js";
import type { Direction, RoomCoords } from "../types/common.js";
import type { Subsystem } from "../loop.js";
import type { ExitType, GameData, MonsterTemplate, RoomExit } from "../types/templates.js";
import type { WorldState } from "./state.js";
import type { MonsterInstance } from "../types/world.js";
import type { Rng } from "../combat/resolve.js";
import { defaultRng } from "../combat/resolve.js";
import type { Clock } from "../util/rng.js";
import { defaultClock } from "../util/rng.js";
import { killStampMinute, reapDeadMonsters } from "./monsterDeath.js";
import { tickMonsterSpells, type MonsterSpellMover } from "./monsterSpells.js";
import { effectiveRoomAttributes, mayEnterMismatchedRoom } from "./roomAttributes.js";
import { moveMonsterDll, type MoveMonsterDeps } from "./moveMonster.js";
import { huntDirection } from "./hunting.js";

// DLL _PICK_VALID_RANDOM_DIRECTION: only these exit types are passable for monsters
export const MONSTER_PASSABLE_EXIT_TYPES: ReadonlySet<number> = new Set([
  0,  // Open
  2,  // Locked
  5,  // Portal
  7,  // WoodBolted
  11, // IronBolted (0xb)
  19, // TrapSpell (0x13) — not in our ExitType enum but DLL allows
  24, // TrapSpell (0x18)
]);

// DLL : wander gate passes per MEDIUM sweep. `_MEDIUM_UPDATE_MONSTERS` zeroes it; the
// gate tests `2 < count` before its roll, so the 4th candidate on is skipped undrawn.
const MAX_PASSES_PER_SWEEP = 3;
/** Groups (+0x124) the wander switch returns on at once. */
const NO_WANDER_GROUPS: ReadonlySet<number> = new Set([0, 2]);
const GROUP_PATROL = 5;

export type WanderMessageHandler = (coords: RoomCoords, text: string) => void;

// DLL _PICK_VALID_RANDOM_DIRECTION: walks the 10 exit slots in direction order; the
// first passable exit is taken, each later one replaces it when GENRDN(0,100) < 0x28 (roll(0,99) < 40, IS-2). It
// excludes nothing else: the caller compares the pick with the last direction +0x12a afterwards.
export function pickValidRandomDirection(exits: readonly RoomExit[], rng: Rng): Direction | null {
  let picked: Direction | null = null;
  for (const exit of [...exits].sort((a, b) => a.direction - b.direction)) {
    if (!MONSTER_PASSABLE_EXIT_TYPES.has(exit.type as number)) continue;
    if (picked === null || rng.roll(0, 99) < 40) picked = exit.direction;
  }
  return picked;
}

/**
 * `_MOVE_MONSTER`'s refusals before its room tests: a Type-3 monster (+0x13a, copied from the
 * template's Type at +0xa5) never moves. Live: the boot-resident Type-3 cave bear of room 2156
 * passed two chase rolls (26 and 1 < follow 30) and stayed put (cavechase2, 2026-10-16). Every mover reaches it through
 * `moveMonsterDll`, so a Type-3 monster draws its wander roll and stays.
 */
export function moveRefused(template: { monsterType: number }): boolean {
  return template.monsterType === 3;
}

// DLL _MOVE_MONSTER room compatibility check (decompile 22891-22904):
// monster.group must match room.monsterType, with three exemptions — see roomAttributes.ts,
// which holds the rule and the evidence for it (F-091).
export function canEnterRoom(
  monsterGroup: number,
  ghostFlag: boolean,
  destRoomMonsterType: number,
  destRoomAttributes: number,
  destRoomType: number,
  exitType: number,
): boolean {
  // `ghostFlag` is an engine-side field with no producer — nothing ever sets it true, and
  // the DLL's gate tests only the group. It is kept so the call sites stay stable.
  // (no-finding: inert, exactly like F-103's zero-valued placeholders — an always-false
  // term cannot alter the outcome, and the DLL has no per-instance ghost flag to model.)
  if (ghostFlag) return true;

  if (monsterGroup === destRoomMonsterType) return true;

  return mayEnterMismatchedRoom(monsterGroup, destRoomAttributes, destRoomType, exitType);
}

/**
 * The wander leg of `_MEDIUM_UPDATE_MONSTER`, after the spell slots and the reap. Per monster
 *   - a lock (+0x1a) skips it; else a monster with +0x88 `hunting` set walks towards the hunted monster and nothing else
 *     (`huntLeg`: it REPLACES the by-type wander; SYS-monster-ai/hunting-monster-branch);
 *   - the switch is on the GROUP (+0x124), not the Type: 0 and 2 never wander;
 *   - group 5 (patrol) draws no roll: the pass cap applies only while the dirty byte +0x135 is clear;
 *   - every other group: the cap, then GENRDN(0,100) (site 0006:15F2), skipped when `(100 - follow)/2 <= roll` (the
 *     instance follow +0x108, F-102/F-125). The roll is drawn at follow 100 too;
 *   - a pass bumps the sweep counter, then `_PICK_VALID_RANDOM_DIRECTION`; a pick equal to +0x12a (the last
 *     direction, reset to -1 by every SLOW visit, world/monsterSlowUpdate.ts) does not move;
 *   - `_MOVE_MONSTER` (world/moveMonster.ts) holds the rest: a Type-3 monster refuses, a Type-2 or Type-1 one refuses
 *     while its pack leader shares the room, so a Type-2 monster left alone wanders (live: koboldpull, the plain kobold
 *     755 -> 754 with no chase draw).
 *   - an enslaved monster (+0x120 bit 0, `flags120`) does not wander: the test sits after the pass cap and ahead of the
 *     roll, so it draws nothing (SYS-spells/enslave-consumer). Bit 1 (a player swung at it this
 *     tick: `_ATTACK_USER_MONSTER`, combat/autocombat.ts) is the same test, and the leg's every exit clears it
 *     (`&= ~2`) except a reaped monster's (SYS-spells/monster-flags120-bit1).
 *   - `_CHECK_MONSTER_CONFUSION` (world/monsterConfusion.ts): a group-5 monster after the pass count, any other after the
 *     roll and ahead of it; a confused one does not move (SYS-monster-ai/confusion).
 */
export function createWanderSubsystem(
  world: WorldState,
  gameData: GameData,
  sendToRoom: WanderMessageHandler = () => {},
  rng: Rng = defaultRng,
  clock: Clock = defaultClock,
  /** The server's `clearPrf` (F-312 G-2: a killerless `_CHECK_KILL_MONSTER` CLRPRFs). */
  dropPrf: () => void = () => {},
  afterKill?: (monster: MonsterInstance, template: MonsterTemplate) => void,
): Subsystem {
  return {
    name: "monsterWander",
    cadence: 3,
    update() {
      // F-084 — the NON-COMBAT REAP, first thing on the medium tick.
      // `_MEDIUM_UPDATE_MONSTER` opens with `if (monster[0xc] < 0) _CHECK_KILL_MONSTER(m, -1)`
      // and only then falls through to the wander AI, so the reaper lives on THIS tier and in
      // THIS routine — not on the SLOW tick that usually did the damage. Before this, a monster
      // driven below zero by any cause but a player's swing was never collected at all.
      // The death line goes to the room (oracle-confirmed: a killerless death still prints the
      // template's DeathMsg); no loot line and no XP accompany it.
      // The routine opens with the active-spell slots (a lasting damage spell's tick), then the reap. Single-monster
      // order is driven (world/monsterSpells.drivenTrace.test.ts); the DLL interleaves slots/reap/wander per monster
      // and the engine runs each pass over all monsters: SYS-monster-ai/medium-sweep-order (the slot pass itself is silent).
      const deps = { world, gameData, rng, send: sendToRoom };
      tickMonsterSpells(gameData, world.monstersInCacheOrder(), monsterSpellMover(deps));
      reapDeadMonsters(world, gameData, killStampMinute(clock.now()), (monster, deathText) => {
        sendToRoom(monster.room, deathText);
      }, rng, dropPrf, afterKill);

      const sweep = { passes: 0 }; // zeroed by `_MEDIUM_UPDATE_MONSTERS`
      // `medium_update_next_monster` walks the active-monster cache by slot (`mem_get_monster`), so the
      // three movers the cap admits are the first in slot order (SYS-monster-ai/wander-iteration-order; BF-012: slot monsbuf included)
      for (const monster of world.monstersInCacheOrder()) wanderMonster(deps, monster, sweep);
    },
  };
}

/**
 * The world half of a monster spell's ability 60 (`_PERFORM_ROUTINE_SPELL_MONSTER_UP`, world/monsterSpells.ts): the
 * monster's room's `_PICK_VALID_RANDOM_DIRECTION` (no room = -1, no draw) and the `_MOVE_MONSTER` the wander leg calls.
 */
export function monsterSpellMover(deps: MoveMonsterDeps): MonsterSpellMover {
  return {
    rng: deps.rng,
    pickDirection: (m) => {
      const room = deps.world.getRoom(m.room);
      return room ? pickValidRandomDirection(room.template.exits, deps.rng) : null;
    },
    move: (m, direction) => {
      moveMonsterDll(deps, m, direction);
    },
  };
}

/** One monster's wander leg (see the comment on `createWanderSubsystem`); `sweep.passes` is. */
export function wanderMonster(deps: MoveMonsterDeps, monster: MonsterInstance, sweep: { passes: number }): void {
  if (monster.hp < 0) return; // `_CHECK_KILL_MONSTER` took it (a 0-HP monster still wanders)
  wanderLeg(deps, monster, sweep);
  if (monster.flags120) monster.flags120 &= ~2; // on every path out of the leg
}

function wanderLeg(deps: MoveMonsterDeps, monster: MonsterInstance, sweep: { passes: number }): void {
  const { world, gameData, rng } = deps;
  if (monster.aggroTarget !== null) return;

  const template = gameData.monsters.get(monster.templateId);
  if (!template) return;
  if (huntLeg(deps, monster, template)) return;
  if (NO_WANDER_GROUPS.has(template.group)) return;

  // The cap compares the signed word: a counter of -1 passes (driven S2-cap).
  const flagged = ((monster.flags120 ?? 0) & 3) !== 0; // bit 0 (Enslave) or bit 1 (swung at this tick)
  if (template.group === GROUP_PATROL) {
    if (!monster.dirty && sweep.passes >= MAX_PASSES_PER_SWEEP) return;
    if (flagged) return;
    // A patrol counts as a mover before the confusion test: a confused one still uses up a pass.
    sweep.passes++;
    if (checkMonsterConfusion(monster, template, gameData, rng, deps.send)) return;
  } else {
    if (sweep.passes >= MAX_PASSES_PER_SWEEP) return;
    if (flagged) return;
    const follow = monster.follow ?? 0;
    if (Math.trunc((100 - follow) / 2) <= rng.roll(0, 99)) return;
    if (checkMonsterConfusion(monster, template, gameData, rng, deps.send)) return; // ahead of the pass count
    sweep.passes++;
  }

  const room = world.getRoom(monster.room);
  if (!room) return;
  const direction = pickValidRandomDirection(room.template.exits, rng);
  if (direction === null || direction === monster.previousDirection) return;

  moveMonsterDll(deps, monster, direction);
}

/**
 * The hunting leg of `medium_update_monster`, for a monster that follows no player: with +0x88 set it heads for
 * the hunted monster (`dir_monster_travelling_coord`, world/hunting.ts) unless `check_monster_confusion` holds it, through
 * `move_monster(mon, dir, -1, 0)`, and takes no other step - no group gate, no pass count, no roll, no `lastdir` test, not even
 * for an enslaved or just-fought monster. A direction of -1 (same room, quarry gone, not on its trail) leaves it standing.
 * True: the monster hunts, the by-type wander is skipped.
 */
export function huntLeg(deps: MoveMonsterDeps, monster: MonsterInstance, template: MonsterTemplate): boolean {
  const hunted = monster.hunting ?? 0;
  if (hunted === 0) return false;
  const dir = huntDirection(deps.world, hunted, monster.room);
  if (dir !== -1 && !checkMonsterConfusion(monster, template, deps.gameData, deps.rng, deps.send)) moveMonsterDll(deps, monster, dir);
  return true;
}
