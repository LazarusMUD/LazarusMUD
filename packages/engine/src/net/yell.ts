import { oppositeDirection, type Direction, type RoomCoords } from "../types/common.js";

/**
 * Where a yell is heard besides the speaker's own room (SYS-chat/yell-neighbour-rooms): `_EXECUTE_INPUT`'s yell block
 * (`execute_input`) walks the ten exit slots in order and, for every slot whose destination long is nonzero
 * tells `(rm->mapnum, rm->exits[i])` -- the SPEAKER'S map with the slot's room number. It does not look at the exit type or at
 * the map a map-change exit leads to (`exitpar1s`): a type-8 slot to room 554 of another map yells into room
 * 554 of the speaker's own map. `exit.destination` carries the exit's own map, so it is replaced by the speaker's.
 * Slot order is the DLL's (direction 0..9), which fixes the order of two lines reaching one listener through two slots.
 * The direction in the line is the opposite of the slot (`revdir[i]`), as the listener sees it.
 */
export function yellNeighbours(
  exits: readonly { direction: number; destination: RoomCoords }[],
  speakerMap: number,
): { from: Direction; at: RoomCoords }[] {
  return [...exits]
    .sort((a, b) => a.direction - b.direction)
    .filter((e) => (e.destination.x | e.destination.y | e.destination.z) !== 0)
    .map((e) => ({
      from: oppositeDirection(e.direction),
      at: { map: speakerMap, x: e.destination.x, y: e.destination.y, z: e.destination.z },
    }));
}
