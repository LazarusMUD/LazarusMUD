/**
 * A room at its data seed (`createRoom`), kept in a leaf so world/roomSnapshot.ts can build a seed without importing the world
 * state (and through it the item limits) back (SYS-platform-beta/engine-runtime-import-cycles).
 */
import { MAX_MONSTER_SLOTS_PER_ROOM } from "../types/common.js";
import type { RoomTemplate } from "../types/templates.js";
import type { Currency, Room } from "../types/world.js";
import { seedFloor } from "./roomContents.js";

export function createRoom(template: RoomTemplate): Room {
  const room: Room = {
    coords: { ...template.coords },
    template,
    monsters: new Array(MAX_MONSTER_SLOTS_PER_ROOM).fill(null),
    monsterCount: 0,
    groundItems: [],
    groundCurrency: emptyCurrency(),
    players: new Set(),
    doorStates: new Map(),
    lastSpawnTime: 0,
    numMons: 0,
    areaCount: 0,
    killedMinute: 0,
    controlRoom: template.controlRoom ?? 0,
    // the DAT record's RF_SPECALIVE (0x08); the boot pass reconciles it (world/bootFill.ts)
    specAlive: (template.permNpc ?? 0) !== 0 && (template.attributes & 0x08) !== 0,
  };
  seedFloor(room, template);
  return room;
}

function emptyCurrency(): Currency {
  return { copper: 0, silver: 0, gold: 0, platinum: 0, runic: 0 };
}
