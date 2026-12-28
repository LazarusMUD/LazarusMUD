import { type Direction, type RoomCoords, oppositeDirection } from "../types/common.js";
import { hearMovementText } from "../data/messages.js";
import type { WorldState } from "./state.js";

/** The DLL's DS:0 reversal table: the exit index as seen from the room behind it (8 up <-> 9 down). */
export const REVERSE_DIRECTION: readonly Direction[] = Array.from({ length: 10 }, (_, d) => oppositeDirection(d));

/** Exit types `_DISPLAY_ENTRY_MOVEMENT` carries the sound through. A type-2 door does not. */
const HEARD_THROUGH: ReadonlySet<number> = new Set([0, 3, 4, 7, 9, 0xb]);

/**
 * `_DISPLAY_ENTRY_MOVEMENT(skip, map, room)`: every exit of the arrival room except `skip`
 * (the side the monster came in by; null = none, the spawn's 0xb) whose type is in HEARD_THROUGH tells the room behind
 * it the movement-heard line (`_TELL_ROOM` with no excluded user). Callers: `_MOVE_MONSTER` after the arrival line
 * (skip = the reverse of the move) and `_GENERATE_MONSTER` after the spawn arrival (22445, skip 0xb).
 * The player mover's `_DISPLAY_MOVEMENT` prints nothing: its gate `!(+0x6e2) & 4` is always 0
 * (disassembly), the block Ghidra dropped.
 */
export function displayEntryMovement(
  world: WorldState,
  arrival: RoomCoords,
  skip: Direction | null,
  send: (coords: RoomCoords, text: string) => void,
): void {
  const room = world.getRoom(arrival);
  if (!room) return;
  for (const exit of [...room.template.exits].sort((a, b) => a.direction - b.direction)) {
    if (exit.direction === skip || !HEARD_THROUGH.has(exit.type as number)) continue;
    send(exit.destination, hearMovementText(REVERSE_DIRECTION[exit.direction]));
  }
}
