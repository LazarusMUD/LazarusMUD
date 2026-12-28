import type { Player } from "../types/player.js";
import type { RoomCoords } from "../types/common.js";
import type { RoomTemplate } from "../types/templates.js";
import type { WorldState } from "./state.js";
import { ARENA_ROOM_TYPE } from "../types/common.js";
import { arenaSafeIn } from "./hangup.js";
import { killAutocombat } from "../player/autocombat.js";
import { dllLine } from "../originals/text.js";

/**
 * The colliseum (room type 5) while `arenasafe` (`world.arenaSafe`) is on: a death-free zone. F-170
 * SYS-room-types/colliseum. Source: `set_user_location`, `user_allowed_in_room`
 * `check_kill_user`.
 */
export function isSafeColliseum(world: Partial<Pick<WorldState, "arenaSafe">>, t: Pick<RoomTemplate, "roomType"> | undefined): boolean {
  return !!t && t.roomType === ARENA_ROOM_TYPE && arenaSafeIn(world);
}

/**
 * `check_kill_user`: in a safe colliseum there is no unconscious state, any HP of 0 or below is a death. The
 * threshold a kill test reads for a player in `room`: 0 there, DEATHHP elsewhere (every test is `hp < 1 && hp <= threshold`).
 */
export function deathThresholdIn(world: Partial<Pick<WorldState, "getRoom" | "arenaSafe">>, p: Player, deathHp: number): number {
  return isSafeColliseum(world, world.getRoom?.(p.room)?.template) ? 0 : deathHp; // optional: the regen tests pass a stub world
}

/**
 * `set_user_location`'s arena snapshot, on a move that records history: entering a safe colliseum from a room
 * that is not one keeps the HP in +0x6FE (`arenahp`) for the death save. A move inside the arena keeps the old value.
 */
export function snapshotArenaHp(world: WorldState, p: Player, dest: RoomCoords): void {
  if (!isSafeColliseum(world, world.getRoom(dest)?.template)) return;
  const from = world.getRoom(p.room)?.template;
  if (from && from.roomType !== ARENA_ROOM_TYPE) {
    p.arenaHp = p.hp;
    p.dirty = true;
  }
}

/** shared by the protected-room and safe-colliseum (:2610) entry refusals. */
export const retaliationRefusal = (): string => dllLine("1118:8d6");

/**
 * `user_allowed_in_room`'s arena checks (after the protected-room refusal, skipped for LOOK <dir>), moving
 * from `from` to `dest`:
 *  - leaving a safe colliseum for another room type: `kill_autocombat_against` (every player fighting the mover stops) and
 *    `kill_autocombat(usr, 1)`, with no line;
 *  - entering one from outside: below half the max HP (integer division) the refusal, then a mover in a retaliation
 *    period (`is_in_retaliation`) the refusal (live s239: 6/1350 down into the Dwarven Arena 6/1351).
 * Returns the refusal line or null.
 */
export function colliseumEntryCheck(
  world: WorldState, p: Player, from: Pick<RoomTemplate, "roomType"> | undefined, dest: Pick<RoomTemplate, "roomType">,
): string | null {
  if (!world.arenaSafe) return null;
  const fromType = from?.roomType ?? 0;
  if (fromType === ARENA_ROOM_TYPE && dest.roomType !== ARENA_ROOM_TYPE) {
    for (const o of world.playersInOnlineOrder()) if (o !== p && o.autocombatPlayer === p.id) killAutocombat(o);
    killAutocombat(p);
  }
  if (dest.roomType === ARENA_ROOM_TYPE && fromType !== ARENA_ROOM_TYPE && p.hp < Math.trunc(p.maxHp / 2)) {
    return dllLine("1118:915");
  }
  if (dest.roomType === ARENA_ROOM_TYPE && fromType !== ARENA_ROOM_TYPE && world.evilTimers.isInRetaliation(p.id)) {
    return retaliationRefusal();
  }
  return null;
}
