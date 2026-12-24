import type { Rng } from "../util/rng.js";
import type { Room } from "../types/world.js";
import type { WorldState } from "./state.js";
import type { MonsterGenerator } from "./generate.js";
import { roomSpecificMonsterAlive } from "./roomAttributes.js";
import { roomWalk } from "./roomWalk.js";

const ROOM_SHOP = 1;
const ROOM_LAIR = 3;
/** `gen < 15` after each create: at most 16 calls. */
const BOOT_FILL_MAX_CALLS = 16;

/**
 * The rooms the boot pass's INIT_ROOMS state visits (`preload_and_generate_buffers`), in its order: map 1
 * room 1 upward. The DLL counts (MAXMISSROOMS 50, MAXMISSMAPS 100, `missrooms` zeroed only at a map's first
 * room, so a map ends after its 50th missing number in all); this walks the rooms that exist, by map then room
 * (`roomWalk`, world/roomWalk.ts), the same 26,720 rooms in the same order on the vanilla data and no skipped room in a world
 * numbered otherwise (SYS-platform-beta/editor-world-anchors-build).
 */
export const bootRoomWalk = roomWalk;

/**
 * The monster half of INIT_ROOMS on a cold start (`reinit == 0`), per room in walk order: a room whose
 * specific monster (permNpc) is not alive generates it, a Lair or Shop room generates its own monsters until
 * `_GENERATE_MONSTER` fails or 16 calls are made, and then the last-kill minute is cleared. It runs once, after `shuffle_mappings` (
 * 1130, 1153) and on the restored active monsters; the DLL slices it over its kicks, the engine runs it whole (ADR-0015).
 * The placed-item put-back and the exit resets of the same room loop draw nothing and live in `putBackPlaced` /
 * `bootResetExits`. Liveness is the room's RF_SPECALIVE bit (`room.specAlive`), cleared first when the room has no permNpc
 *  or when no active monster of the permNpc's template has this room as its home (the
 * search reads template, map and genroom, not where it stands; SYS-spawn/specalive-home-room). Not modelled: the recovery
 * boot's duplicate kill in the same search (`SYS-spawn/recovery-boot`).
 */
export function bootFillRooms(world: WorldState, generator: MonsterGenerator, rng: Rng): void {
  // A monster made by this pass is homed in a room already walked, so the homes can be read once.
  const homed = permNpcHomes(world);
  for (const room of bootRoomWalk(world)) {
    const t = room.template;
    const permNpc = t.permNpc ?? 0;
    if (permNpc === 0) {
      room.specAlive = false;
    } else {
      if (room.specAlive && !homed.has(homeKey(room, permNpc))) room.specAlive = false;
      if (!roomSpecificMonsterAlive(room)) generator.generate(room, rng, { specific: permNpc });
    }
    if (t.roomType === ROOM_LAIR || t.roomType === ROOM_SHOP) {
      for (let i = 0; i < BOOT_FILL_MAX_CALLS; i++) {
        if (!generator.generate(room, rng, { specific: t.byNumber ?? 0 })) break;
      }
    }
    // After the fills: a kill shortly before the restart still holds the room's regen delay; the minute
    // comes back with the saved room record (world/roomState.ts `lastKill`).
    room.killedMinute = 0;
  }
}

function homeKey(room: Room, templateId: number): string {
  return `${room.coords.map}/${room.coords.x}/${templateId}`;
}

/** Every active monster as (home map, home room, template): the boot search's match. */
function permNpcHomes(world: WorldState): Set<string> {
  const out = new Set<string>();
  for (const m of world.allMonsters()) {
    const home = m.homeRoom ?? m.room;
    out.add(`${home.map}/${home.x}/${m.templateId}`);
  }
  return out;
}

/**
 * The bit as a clean shutdown would have saved it: set where an active monster of the room's permNpc template is homed. For a
 * room snapshot written before the bit was saved (and the driven boot start states, which build it the same way); the boot
 * pass then reconciles it as above.
 */
export function deriveSpecAlive(world: WorldState): void {
  const homed = permNpcHomes(world);
  for (const room of world.allRooms()) {
    const permNpc = room.template.permNpc ?? 0;
    room.specAlive = permNpc !== 0 && homed.has(homeKey(room, permNpc));
  }
}
