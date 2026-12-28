import { countDown, isDown } from "../combat/smashDown.js";
import type { Direction, RoomCoords } from "../types/common.js";
import { ExitType, type GameData, type MonsterTemplate } from "../types/templates.js";
import type { MonsterInstance } from "../types/world.js";
import type { Rng } from "../util/rng.js";
import type { WorldState } from "./state.js";
import { monsterHasAbility } from "../combat/fighter.js";
import { monsterMoveArrival, monsterMoveDeparture } from "../data/messages.js";
import { canEnterRoom, moveRefused } from "./wander.js";
import { effectiveRoomAttributes } from "./roomAttributes.js";
import { REVERSE_DIRECTION, displayEntryMovement } from "./hearMovement.js";
import { u16 } from "../util/int16.js";

export type MoveMessageHandler = (coords: RoomCoords, text: string) => void;

export interface MoveMonsterDeps {
  world: WorldState;
  gameData: GameData;
  rng: Rng;
  send: MoveMessageHandler;
}

/** Ability 0x4a: the monster never moves. */
const ABILITY_NO_MOVE = 0x4a;
/** Ability 0x44: a GENRDN(0,100) < 50 refusal on every move (draw site 1058). */
const ABILITY_HALF_MOVE = 0x44;
/** Exit types `_MOVE_MONSTER`'s switch refuses outright. */
const REFUSED_EXIT_TYPES: ReadonlySet<number> = new Set([
  ExitType.Companion, ExitType.KeyItem, ExitType.Toll, ExitType.Hidden, ExitType.AddOnGated, ExitType.Blocked,
]);
const GROUP_DOOR_PASSER = 0x26;
const GROUP_BOLT_PASSER = 5;

/**
 * DLL `_MOVE_MONSTER(id, dir, user, isPull)`, the one mover behind the wander pass, the FAST chase
 * `_HANDLE_FOLLOWING_MONSTERS` and the pack pull. Every outside caller passes isPull 0; the pull passes 1. In order:
 * 1. ability 0x4a refuses; ability 0x44 draws GENRDN(0,100) and refuses below 50.
 * 2. The held bit +0x120&8 (set by a strong bash) decrements +0x15a, clears at < 1, refuses: not
 *    modelled, the engine has no producer for the bit (SYS-monster-ai/held-bit).
 * 3. Leader present (isPull 0, Type 1 or 2): another Type-1 monster in the room with the mover's
 *    template pack group +0x68 refuses the move. For a Type-1 mover only one with MORE experience counts (instance
 *    +0x8, the template experience copied by `_GENERATE_MONSTER`).
 * 4. Type 3 refuses; no exit refuses; the destination's group gate (F-091, `canEnterRoom`).
 * 5. The exit-type switch: 1/3/4/6/8/0xc refuse; a closed type-2 door passes only group 0x26; a closed 7/0xb door
 *    passes groups 5 and 0x26; a trap 9/0x18 in state 0/2/3 costs GENRDN(para1/2, para1+1) HP (0x18 clamps at 0);
 *    everything else passes.
 * 6. The move, its two room lines (F-124), the neighbours' movement-heard line (world/hearMovement.ts), then the pack
 *    pull when the mover is Type 1 and isPull is 0.
 * Returns true when the monster moved.
 */
export function moveMonsterDll(
  deps: MoveMonsterDeps,
  monster: MonsterInstance,
  direction: Direction,
  isPull = false,
): boolean {
  const { world, gameData, rng } = deps;
  const template = gameData.monsters.get(monster.templateId);
  if (!template) return false;

  if (monsterHasAbility(ABILITY_NO_MOVE, monster, template, gameData)) return false;
  if (monsterHasAbility(ABILITY_HALF_MOVE, monster, template, gameData) && rng.roll(0, 99) < 50) return false;
  // F-239: a SMASH-downed monster spends the move getting up: one count, no line.
  if (isDown(monster)) {
    countDown(monster);
    monster.dirty = true;
    return false;
  }

  const departure = { ...monster.room };
  if (!isPull && (template.monsterType === 1 || template.monsterType === 2) && leaderPresent(monster, template, deps)) {
    return false;
  }
  if (moveRefused(template)) return false;

  const room = world.getRoom(departure);
  if (!room) return false;
  const exit = room.template.exits.find((e) => e.direction === direction);
  if (!exit) return false;
  const destRoom = world.getRoom(exit.destination);
  if (!destRoom) return false;
  if (
    !canEnterRoom(
      template.group,
      monster.ghostFlag,
      destRoom.template.monsterType,
      // F-109: the room's runtime `SpecificMonsterAlive` bit (room.specAlive), not the .DAT copy.
      effectiveRoomAttributes(destRoom),
      destRoom.template.roomType,
      exit.type as number,
    )
  ) {
    return false;
  }

  const type = exit.type as number;
  if (REFUSED_EXIT_TYPES.has(type)) return false;
  // Door state word (type 2: para2, 7/0xb: para1): 0 open. The engine's {locked, bolted} is open iff neither is set,
  // and no state record is the closed default (commands/move.ts `doorExitRefusal`).
  const ds = room.doorStates.get(direction);
  const doorClosed = !ds || ds.locked || ds.bolted;
  if (type === ExitType.Locked && doorClosed && template.group !== GROUP_DOOR_PASSER) return false;
  if (
    (type === ExitType.WoodBolted || type === ExitType.IronBolted) &&
    doorClosed &&
    template.group !== GROUP_BOLT_PASSER &&
    template.group !== GROUP_DOOR_PASSER
  ) {
    return false;
  }
  if (type === ExitType.Trap || type === ExitType.TrapSpell) {
    const trapState = ds?.trapState ?? exit.para2;
    if (trapState === 0 || trapState === 2 || trapState === 3) {
      // GENRDN(lo>>1 | (hi&1)<<15, lo+1): the long's halves as 16-bit words (driven: para1 0x10004 -> GENRDN(0x8002, 5)).
      monster.hp -= rng.roll(u16(exit.para1 >>> 1), u16(exit.para1));
      if (type === ExitType.TrapSpell && monster.hp < 0) monster.hp = 0;
      monster.dirty = true;
    }
  }

  // +0x12a (the last direction) is written before the take, so a full destination keeps it.
  monster.previousDirection = direction;
  if (!destRoom.monsters.includes(null)) {
    // `_TAKE_MONSTER_FROM_ROOM`, then a failed `_ADD_MONSTER_TO_ROOM` puts it back in the departure room's lowest free
    // slot (driven A-destfill: a mover in slot 3 behind an empty slot 0 comes back in slot 0).
    const slot = room.monsters.indexOf(monster.instanceId);
    const free = room.monsters.indexOf(null);
    if (slot >= 0 && free >= 0 && free < slot) {
      room.monsters[slot] = null;
      room.monsters[free] = monster.instanceId;
    }
    return false;
  }
  if (!world.moveMonster(monster, exit.destination, direction)) return false; // F-111 trail push

  // F-124: the generic `_MOVE_MONSTER` lines, never the template's moveMsg.
  deps.send(departure, monsterMoveDeparture(monster.name, direction));
  deps.send(monster.room, monsterMoveArrival(monster.name, direction));
  displayEntryMovement(world, monster.room, REVERSE_DIRECTION[direction], deps.send);

  if (!isPull && template.monsterType === 1) pullPack(deps, template, departure, direction);
  return true;
}

/** a Type-1 monster of the mover's pack (by template +0x68) holds it in the room. */
function leaderPresent(monster: MonsterInstance, template: MonsterTemplate, deps: MoveMonsterDeps): boolean {
  for (const other of deps.world.monstersInRoom(monster.room)) {
    if (other.instanceId === monster.instanceId) continue;
    const otherTemplate = deps.gameData.monsters.get(other.templateId);
    if (!otherTemplate || otherTemplate.monsterType !== 1) continue;
    if (template.monsterType === 1 && otherTemplate.experience <= template.experience) continue;
    if (otherTemplate.packGroup === template.packGroup) return true;
  }
  return false;
}

/**
 * The pull. One pass over the departure room's 15 slots while the count is below the byte +0xa7
 * of the CURRENT template: it starts as the leader's and is re-read from every Type-2 or lower-experience Type-1
 * monster examined, whatever its pack (`local_12`). Of those, one with the leader's pack is counted and
 * moved by `_MOVE_MONSTER(..., isPull 1)`, which may still refuse it. A limit of 0 pulls nobody.
 * `_TAKE_MONSTER_FROM_ROOM` zeroes the slot (no compaction), so the walk goes on from the next slot.
 */
function pullPack(deps: MoveMonsterDeps, leader: MonsterTemplate, departure: RoomCoords, direction: Direction): void {
  const room = deps.world.getRoom(departure);
  if (!room) return;
  let current = leader;
  let pulled = 0;
  for (let slot = 0; slot < room.monsters.length && pulled < current.packSizeLimit; slot++) {
    const id = room.monsters[slot];
    if (id === null || id === undefined) continue;
    const follower = deps.world.getMonster(id);
    if (!follower) continue;
    const t = deps.gameData.monsters.get(follower.templateId);
    if (!t) continue;
    if (t.monsterType !== 2 && !(t.monsterType === 1 && t.experience < leader.experience)) continue;
    current = t;
    if (t.packGroup !== leader.packGroup) continue;
    pulled++;
    moveMonsterDll(deps, follower, direction, true);
  }
}
