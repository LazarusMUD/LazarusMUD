import type { Direction, RoomCoords } from "../types/common.js";
import type { MonsterInstance } from "../types/world.js";
import type { WorldState } from "./state.js";

/**
 * SYS-monster-ai/hunting-monster-branch + SYS-companions/summon-at-monster: the monster-hunts-monster state (actmon +0x88 `hunting`
 * and +0x60 `hunters[10]`) of the recovered 1.11p source. One producer, two consumers, all in this change:
 *   - producer: a player's Summon Creature cast at a monster, `cast_monster_target` ABL_SUMMON -
 *     `summonHuntsTarget` below, called by the live host (quests/host.ts `commandCastMonsterTarget`);
 *   - consumer A, the medium update (`medium_update_monster`): world/wander.ts `huntLeg`
 *   - consumer B, the ENERGY pass (`do_monster_combat`): combat/targetSelect.ts `runMonsterPass`, whose caller
 *     (combat/autocombat.ts) walks or swings with `huntDirection`.
 * Nothing else writes `hunting` (`generate_monster` zeroes it) and nothing reads `hunters`.
 */

/** `NHUNTERS`: the length of an actmon's `hunters`. */
export const NHUNTERS = 10;

/**
 * `dir_monster_travelling_coord(monster, room, map)`: which way the hunted monster left `from`, or -1 when it does
 * not exist, is still in that room, never passed through it, or no exit leads on to its next room.
 *
 * The DLL keeps `trail[0..9]` = the rooms the monster ENTERED, latest first (`_MOVE_MONSTER` shifts the array and writes the new room
 * to slot 0, created zeroed, so the room it was born in is not on it). It scans slots 1..9 for `from` (room NUMBERS
 * only, the map is not compared) and returns the lowest-numbered exit of `from` whose destination number is the slot before it.
 * The engine's `trail` holds `{room: the room left, direction}` per move, oldest first (types/world.ts, F-111): the slots are
 * `trail[0] = monster.room`, `trail[k] = trail[len - k].room` for k = 1..len-1. The oldest entry's own `room` would be slot `len`
 * (a room the DLL does not hold: the birth room, or the 11th), so it is never used.
 */
export function huntDirection(world: WorldState, huntedId: number, from: RoomCoords): Direction | -1 {
  const hunted = world.getMonster(huntedId);
  if (!hunted) return -1;
  if (hunted.room.x === from.x) return -1;
  const slots = monsterTrailSlots(hunted);
  const exits = world.getRoom(from)?.template.exits;
  for (let i = 1; i < NAMTRAIL; i++) {
    if (slots[i] !== from.x || !exits) continue;
    for (let j = 0; j < 10; j++) {
      const e = exits.find((x) => x.direction === j);
      if (e && e.destination.x !== 0 && e.destination.x === slots[i - 1]) return j as Direction;
    }
  }
  return -1;
}

/** `NAMTRAIL`: the length of an actmon's `trail` (+0x38). */
export const NAMTRAIL = 10;

/**
 * The DLL's `trail[0..9]` of a monster, as room NUMBERS (the map is not kept): `[0]` = the room it is in, then the rooms it entered
 * before, latest first, 0 where it has made fewer moves (`_MOVE_MONSTER`, created zeroed). Built from the engine's
 * `{room left, direction}` trail (types/world.ts): slot k = `trail[len - k].room` for k = 1..len-1. The oldest entry's room (the birth
 * room, or the 11th back) is not a slot. Readers: `huntDirection` and the TRACK command (commands/track.ts).
 */
export function monsterTrailSlots(m: MonsterInstance): number[] {
  const trail = m.trail ?? [];
  const slots = new Array<number>(NAMTRAIL).fill(0);
  slots[0] = m.room.x;
  for (let k = 1; k < trail.length && k < NAMTRAIL; k++) slots[k] = trail[trail.length - k].room.x;
  return slots;
}

/**
 * The producer's writes (`cast_monster_target`, ABL_SUMMON, duration 0), after `generate_monster` made `created`
 * in the caster's room: the new monster is dirty and hunts the target, every FREE (0) `hunters[]` slot of the target takes the new
 * id (the source's "(sic)": all of them, not the first) and the target is dirty if any did, and the new monster's +0x114 (`friendly`)
 * is 0. Nothing when either monster is gone (the `NULL` checks).
 */
export function summonHuntsTarget(target: MonsterInstance | undefined, created: MonsterInstance | undefined): void {
  if (!target || !created) return;
  created.dirty = true;
  created.hunting = target.instanceId;
  const hunters = (target.hunters ??= new Array<number>(NHUNTERS).fill(0));
  for (let j = 0; j < NHUNTERS; j++) {
    if (hunters[j] === 0) {
      hunters[j] = created.instanceId;
      target.dirty = true;
    }
  }
  created.lostTargetCounter = 0;
}

/** What `do_monster_combat`'s hunting branch decides for one visit. */
export type HuntStep = { walk: Direction } | { attack: number } | null;

/**
 * A direction known: walk it (the caller still asks `check_monster_confusion` first). Else, unless +0x114 (`friendly`, the engine's
 * `lostTargetCounter`) is set, `attack_monster_monster(mon, hunting)` - whether or not the quarry is in reach (the callee does no room
 * test). Else nothing.
 */
export function huntStep(world: WorldState, hunter: MonsterInstance): HuntStep {
  const quarry = hunter.hunting ?? 0;
  const dir = huntDirection(world, quarry, hunter.room);
  if (dir !== -1) return { walk: dir };
  return hunter.lostTargetCounter === 0 ? { attack: quarry } : null;
}
