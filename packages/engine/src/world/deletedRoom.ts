import { resolveReplacement } from "../content/contentDeletes.js";
import type { RoomCoords } from "../types/common.js";
import { roomKey, type GameData } from "../types/templates.js";
import { admitItem, releaseItem } from "./itemLimits.js";
import { moveRoomContents, type FloorRoom } from "./roomContents.js";
import type { WorldState } from "./state.js";

/*
 * A room the content lost (a publish deleted it), shared by the live apply (content/liveApply.ts removeRoom) and the boot
 * (world/bootRestore.ts) so a restart from a save older than the publish ends where the live apply did
 * (SYS-platform-beta/editor-restart-before-drain-floor). Vanilla data never loses a room: neither path runs there.
 */

/** The room a publish named for a deleted room (its delete chain followed), when it stands in the world; else undefined. */
export function deletedRoomReplacement(world: WorldState, gd: GameData, coords: RoomCoords): RoomCoords | undefined {
  const deletes = gd.content?.deletes;
  if (!deletes) return undefined;
  const toId = resolveReplacement(deletes, "rooms", `${coords.map}/${coords.x}`, (s) => {
    const [m, n] = s.split("/").map(Number);
    return gd.rooms.has(roomKey({ map: m!, x: n!, y: 0, z: 0 }));
  });
  if (!toId) return undefined;
  const [m, n] = toId.split("/").map(Number);
  const to = { map: m!, x: n!, y: 0, z: 0 } as RoomCoords;
  return world.getRoom(to) ? to : undefined;
}

/**
 * A deleted room's floor: moved to its replacement with the DLL's room-contents move on either map (overflow follows the
 * replacement's exits), then what the move leaves behind (everything with no replacement; a non-gettable copy the move does
 * not take) leaves the world, and its limited copies leave the counts, so no count outlives its copy.
 */
export function moveDeletedRoomFloor(world: WorldState, gd: GameData, from: FloorRoom & { coords: RoomCoords }, to: RoomCoords | undefined): void {
  const release = (id: number): void => releaseItem(world, gd, id);
  if (to) {
    moveRoomContents(gd, {
      room: (map, n) => (map === from.coords.map && n === from.coords.x ? from : world.getRoom({ map, x: n, y: 0, z: 0 } as RoomCoords)),
      admit: (i) => admitItem(world, gd, i),
      release,
    }, from.coords.map, from.coords.x, to.x, to.map);
  }
  for (const it of [...from.groundItems, ...(from.hiddenItems ?? [])]) if (it) release(it.templateId);
}
