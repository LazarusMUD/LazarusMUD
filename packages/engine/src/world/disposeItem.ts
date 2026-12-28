import { ExitType } from "../types/templates.js";
import type { GameData } from "../types/templates.js";
import type { Room } from "../types/world.js";
import type { WorldState } from "./state.js";
import { admitItem } from "./itemLimits.js";
import { hasVisibleSlot } from "./groundSlots.js";
import { addFloorItem } from "./roomContents.js";

/**
 * `_DISPOSE_OF_ITEM_IN_ROOM(room, map, item, charges)`: the gated `_ADD_ITEM_TO_ROOM` into the room's
 * visible slots (the source calls the same add twice; `hasVisibleSlot`, 17 slots with same-id stacking), else each exit's room in
 * direction order (not Remote Action / Map Change), depth-first, at most six deep (`disposedepth > 5`). True when placed.
 *
 * Callers: the player's death and suicide drops (live: deathtext.json, a suicide in 1/849 with its visible slots full put its items in
 * 1/847) and a monster's carried items on its death (`_CHECK_KILL_MONSTER`).
 *
 * The DLL's search revisits rooms (up to 10^6 checks when a whole neighbourhood is full). A failed room stays failed for the whole
 * search, so `failed` keeps the most depth a room has been searched with and a shallower revisit is skipped: the same first fit, at
 * most rooms x 6 checks.
 */
export function disposeItemInRoom(
  world: WorldState,
  gameData: GameData,
  room: Room | undefined,
  item: { templateId: number; charges: number },
  depth = 0,
  failed = new Map<string, number>(),
): boolean {
  if (!room || depth >= 6) return false;
  const key = `${room.coords.map}/${room.coords.x}`;
  if ((failed.get(key) ?? -1) >= 6 - depth) return false;
  if (hasVisibleSlot(room, item) && admitItem(world, gameData, item.templateId)) {
    addFloorItem(room, { templateId: item.templateId, charges: item.charges });
    return true;
  }
  const exits = [...room.template.exits].sort((a, b) => a.direction - b.direction);
  for (const e of exits) {
    if (e.type === ExitType.Blocked || e.type === ExitType.AddOnGated) continue;
    if (disposeItemInRoom(world, gameData, world.findRoomByNumber(e.destination.x, room.coords.map), item, depth + 1, failed)) return true;
  }
  failed.set(key, 6 - depth);
  return false;
}
