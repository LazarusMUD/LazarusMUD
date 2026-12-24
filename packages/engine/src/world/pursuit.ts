import { countDown, isDown, risesText } from "../combat/smashDown.js";
import { checkMonsterConfusion } from "./monsterConfusion.js";
import type { Direction, RoomCoords } from "../types/common.js";
import type { Subsystem } from "../loop.js";
import type { GameData, MonsterTemplate } from "../types/templates.js";
import type { WorldState } from "./state.js";
import type { MonsterInstance } from "../types/world.js";
import type { Player } from "../types/player.js";
import type { Rng } from "../combat/resolve.js";
import { defaultRng } from "../combat/resolve.js";
import { moveMonsterDll } from "./moveMonster.js";
import { monsterCanPerceive } from "../combat/aggro.js";
import { endEnslavement } from "./monsterSpells.js";

// DLL pursuit-ARM gate, `_ATTACK_USER_MONSTER`. On a
// successful player engage the DLL draws GENRDN(1,100) (the "3F17" draw, once at engage
// — combat-rng-draw-order.md:234/276) and, if this predicate passes, STRCPYs the
// attacker's name into monster+0x1a (the lock, `aggroTarget`), so the monster gives chase once
// the player leaves the room. This is NOT a monster morale/flee roll (the draw-order doc's
// old label — its own trace showed follow=100 monsters did not flee); the store target is
// the same field the FAST pursuit loop reads (`_FAST_UPDATE_MONSTER` :20036).
//   field_120 & 1 (enslaved, written by Enslave Creature, castMonsterTarget.ts): tested FIRST, so an enslaved monster
//     draws nothing and arms no lock (SYS-spells/enslave-consumer).
//   field_124 == 0x25 (group 37): never pursues.   field_124 == 5 (group 5): only arm when
//     not already tracking someone.   field_106 ∈ {0,3,4} (alignment): bypasses the roll.
//   field_0x108 = follow (the GENRDN threshold). F-102: field_0x108 is a per-INSTANCE
//     field written from the template only at boot, so the threshold is read from the
//     monster instance (`monster.follow`), NOT the template — a post-boot respawn carries
//     follow=0 and can only arm via the alignment bypass (and never catch up).
export function shouldArmPursuit(
  template: { alignment: number; group: number },
  monster: { follow?: number; aggroTarget: number | null; flags120?: number },
  armRoll: number, // the 3F17 GENRDN(1,100) draw, == genrnd(1,100) == roll(1,99)
): boolean {
  if (((monster.flags120 ?? 0) & 1) !== 0) return false; // field_120 & 1 == 0
  if (template.group === 37) return false; // field_124 != 0x25
  const rollOrAlign =
    armRoll < (monster.follow ?? 0) || // GENRDN(1,100) < instance follow (field_0x108)
    template.alignment === 0 ||
    template.alignment === 3 ||
    template.alignment === 4;
  if (!rollOrAlign) return false;
  // field_124 != 5 || monster+0x1a == '' — group 5 must not re-target while already pursuing.
  if (template.group === 5 && monster.aggroTarget !== null) return false;
  return true;
}

export type PursuitMessageHandler = (coords: RoomCoords, text: string) => void;

/**
 * DLL `_DIR_PLAYER_TRAVELLING_COORD(usr, room, map)`: the direction from the monster's room that
 * the target player last walked, read from the player's saved 20-room history (`Player.roomHistory`, newest first; +0x547 maps /
 * +0x597 rooms). Entry k = 1..19: the player stood in `history[k]` (room AND map equal the monster's) and went on to
 * `history[k-1]`; the answer is the FIRST direction 0..9 of the monster's room whose exit destination is that room number
 * (the room number alone is compared, no map; the exit TYPE is not looked at, `_MOVE_MONSTER` refuses the bad ones). The
 * first matching entry wins. None -> -1: there is no adjacency fallback, and a target who is already in the monster's room
 * (by room number) has no direction. SYS-spells/enslave-fast-update, driven: harness/fixtures/driven/monster-pursuit.
 */
export function findDirectionToPlayer(
  monster: MonsterInstance,
  target: Player,
  world: WorldState,
): Direction | null {
  const room = world.getRoom(monster.room);
  if (!room) return null;
  if (sameRoomNumber(target.room, monster.room)) return null;

  const history = target.roomHistory ?? [];
  for (let k = 1; k < 20 && k < history.length; k++) {
    const at = history[k];
    if (at.map !== monster.room.map || !sameRoomNumber(at, monster.room)) continue;
    const to = history[k - 1];
    for (let d = 0; d < 10; d++) {
      const exit = room.template.exits.find((e) => e.direction === d);
      if (exit && (exit.destination.x | exit.destination.y | exit.destination.z) !== 0 && sameRoomNumber(exit.destination, to)) return exit.direction; // a dest long of 0 = no exit
    }
  }
  return null;
}

/**
 * `_FAST_UPDATE_MONSTER`, every FAST tick for every monster with a lock (+0x1a, `aggroTarget`)
 *   - target offline: the stale counter +0x11f (`staleTicks`) goes up;
 *   - target in the monster's room (the room NUMBER alone, any map): nothing (the ENERGY-tick pass fights it);
 *   - target elsewhere: hidden/sneaking needs ability 0x39; a target who moved since the last ENERGY/MEDIUM character
 *     tick (`player+0x6e2 & 0x40`, `movedSinceTick`) is not chased; same map only; GENRDN(0,100) < instance follow
 *     (+0x108; an enslaved monster, +0x120 bit 0, skips the roll and draws nothing); then `_DIR_PLAYER_TRAVELLING_COORD`
 *     (the target's room history, {@link findDirectionToPlayer}) and `_MOVE_MONSTER` (which refuses a Type-3 monster,
 *     `moveRefused`, and every refused exit type). A move (or a confused monster) leaves the
 *     counter alone; any failure bumps it.
 *   - a move only relocates the monster: `_MOVE_MONSTER` attacks nothing, so an arrival in the target's room fights on
 *     the next ENERGY pass, like any locked monster (live: lockchase/cavechase, every monster round
 *     sits on the 0006:044D ENERGY coin).
 *   - above 15 the lock clears and the counter resets; a group 0x25 monster is removed instead. An
 *     enslaved monster then also loses the bit and its Enslave spell slots (`endEnslavement`).
 * The counter is NOT reset by a successful move or a re-lock; `_ATTACK_MONSTER_USER` zeroes it.
 * First, for a monster that follows someone (the caller's +0x1a filter), the SMASH knock-down count (
 * F-239, combat/smashDown.ts). Driven: world/pursuit.drivenTrace.test.ts; the filter: s124 live rise timing.
 */
export function createPursuitSubsystem(
  world: WorldState,
  gameData: GameData,
  sendToRoom: PursuitMessageHandler = () => {},
  rng: Rng = defaultRng,
): Subsystem {
  return {
    name: "monsterPursuit",
    // F-102: the DLL runs `_FAST_UPDATE_MONSTER` on the FAST (1s) tier, and F-083 measured the
    // cursor completing a full sweep inside its tick (population-invariant), so every buffered
    // monster gets its pursuit update every tick.
    cadence: 1,
    update() {
      for (const monster of world.monstersInCacheOrder()) { // the fast cursor's slot walk (mem_get_monster)
        // `_FAST_UPDATE_NEXT_MONSTER` runs the fast pass only for a monster following someone (+0x1a).
        if (monster.aggroTarget === null) continue;
        // F-239: fast_update_monster's first step: a SMASH-downed one counts down and, up, tells its room.
        if (isDown(monster) && countDown(monster)) sendToRoom(monster.room, risesText(monster.name));
        if (monster.hp <= 0) continue;

        const template = gameData.monsters.get(monster.templateId);
        if (!template) continue;

        const target = world.getPlayer(monster.aggroTarget);
        if (!target) {
          monster.staleTicks = (monster.staleTicks + 1) & 0xff;
          monster.dirty = true;
        } else if (!sameRoomNumber(target.room, monster.room) && !chase(monster, template, target)) {
          // `+0x11f` is a byte: 255 + 1 wraps to 0.
          monster.staleTicks = (monster.staleTicks + 1) & 0xff;
          monster.dirty = true;
        }

        if (monster.staleTicks > STALE_LIMIT) {
          if (template.group === 37) {
            // (monster, 1): the silent removal, no line (live 2026-10-16, harness/lockDesk.oracle.test.ts).
            world.generator?.onMonsterRemoved(monster);
            world.removeMonster(monster.instanceId, true);
            continue;
          }
          monster.aggroTarget = null;
          monster.staleTicks = 0;
          monster.dirty = true;
          if (((monster.flags120 ?? 0) & 1) !== 0) endEnslavement(monster, gameData);
        }
      }
    },
  };

  /** One chase step toward an away target; true when the monster moved (no counter bump). */
  function chase(monster: MonsterInstance, template: MonsterTemplate, target: Player): boolean {
    if (!monsterCanPerceive(template, target)) return false;
    if (target.movedSinceTick) return false; // `(player+0x6e2 & 0x40) == 0`
    if (target.room.map !== monster.room.map) return false;
    // GENRDN(0,100) = [0,99] < instance follow (F-102: 0 for post-boot spawns, so they never catch up); not drawn for an
    // enslaved monster (+0x120 bit 0).
    if (((monster.flags120 ?? 0) & 1) === 0 && rng.roll(0, 99) >= (monster.follow ?? 0)) return false;

    const direction = findDirectionToPlayer(monster, target, world);
    if (direction === null) return false;
    // A confused monster stays put and loses no round (SYS-monster-ai/confusion).
    if (checkMonsterConfusion(monster, template, gameData, rng, sendToRoom)) return true;
    // `_MOVE_MONSTER` (world/moveMonster.ts): every gate, the generic lines (F-124) and the pack pull.
    return moveMonsterDll({ world, gameData, rng, send: sendToRoom }, monster, direction);
  }
}

/** `0xf < +0x11f`. */
const STALE_LIMIT = 15;

/**
 * "In the monster's room" is the room number alone: the DLL compares the player's +0xc8/+0xca with the monster's +0x10/+0x12
 *  and never the map, so a target in room N of another map counts as present (no chase, no bump).
 */
function sameRoomNumber(a: RoomCoords, b: RoomCoords): boolean {
  return a.x === b.x && a.y === b.y && a.z === b.z;
}
