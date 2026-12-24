import type { Room } from "../types/world.js";
import type { WorldState } from "./state.js";

/**
 * The rooms the boot fill (INIT_ROOMS) and the nightly sweep (MCUROU) visit, in their order: every room
 * that exists, by map number then room number (SYS-platform-beta/editor-world-anchors-build).
 *
 * The DLL finds rooms by counting up (map 1, 2, 3 and room 1, 2, 3, with a miss limit of 50 rooms and 100 maps). That is a
 * DOS-era shape, and it would skip a world whose rooms start at 0 or leave a gap over 50. On the vanilla data the counting walk
 * visits all 26,720 rooms and no room lies past a limit, so this order is the same (pinned by `roomWalk.test.ts`
 * against a copy of the counting walk).
 */
export function roomWalk(world: Pick<WorldState, "allRooms">): Room[] {
  return [...world.allRooms()].sort((a, b) => a.coords.map - b.coords.map || a.coords.x - b.coords.x);
}
