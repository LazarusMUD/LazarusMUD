/**
 * The room records the world snapshot saves (world/roomState.ts has the why): a room's record, its data seed, and the rooms
 * whose record differs from it. Kept apart from the restore and put-back half so world/itemLimits.ts (the snapshot writer)
 * reads it without importing the put-back's limit gate back (SYS-platform-beta/engine-runtime-import-cycles).
 */
import type { Currency, DoorState, Room } from "../types/world.js";
import type { Direction } from "../types/common.js";
import type { ItemInstance } from "../types/player.js";
import type { RoomTemplate } from "../types/templates.js";
import type { WorldState } from "./state.js";
import { createRoom } from "./newRoom.js";
/** One room's saved state, keyed by its coords. */
export interface SavedRoom {
  map: number;
  room: number;
  state: RoomRecordState;
}

export interface RoomRecordState {
  items: ItemInstance[];
  holes?: number[];
  hidden?: ItemInstance[];
  hiddenHoles?: number[];
  coins: Currency;
  hiddenCoins?: Currency;
  exits?: [Direction, DoorState][];
  /** `lastkill` (+0x559, the engine's `killedMinute`): saved with the record, so the next boot's fill still sees a recent kill. */
  lastKill?: number;
  /** RF_SPECALIVE (`room.specAlive`), for a room with a permNpc (SYS-spawn/specalive-home-room). */
  specAlive?: boolean;
}

/** The marker row's version: 2 = the records carry `specAlive`. A snapshot from before has no version. */
export const ROOM_SNAPSHOT_VERSION = "2";

/** The persistence seam (`PlayerDatabase` satisfies it structurally). */
export interface RoomStateStore {
  hasRoomSnapshot(): boolean;
  loadRoomStates(): SavedRoom[];
  /** The marker row's version ("" before versions). */
  roomSnapshotVersion?(): string;
}

/** Whether the saved room records carry the RF_SPECALIVE bit; when not, boot derives it (`deriveSpecAlive`). */
export function roomSnapshotKeepsLiveness(store: RoomStateStore | null): boolean {
  return store?.hasRoomSnapshot() === true && store.roomSnapshotVersion?.() === ROOM_SNAPSHOT_VERSION;
}

/** One room's record as the snapshot saves it (exported for the snapshot's property test). */
export function recordState(room: Room): RoomRecordState {
  const s: RoomRecordState = { items: room.groundItems, coins: room.groundCurrency };
  if (room.groundHoles?.length) s.holes = room.groundHoles;
  if (room.hiddenItems?.length) s.hidden = room.hiddenItems;
  if (room.hiddenHoles?.length) s.hiddenHoles = room.hiddenHoles;
  if (room.hiddenCurrency && Object.values(room.hiddenCurrency).some((v) => v !== 0)) s.hiddenCoins = room.hiddenCurrency;
  if (room.doorStates.size) s.exits = [...room.doorStates.entries()].sort((a, b) => a[0] - b[0]);
  if (room.killedMinute) s.lastKill = room.killedMinute;
  if ((room.template.permNpc ?? 0) !== 0) s.specAlive = room.specAlive === true;
  return s;
}

const seeds = new WeakMap<RoomTemplate, string>();

function seedOf(template: RoomTemplate): string {
  let s = seeds.get(template);
  if (s === undefined) {
    s = JSON.stringify(recordState(createRoom(template)));
    seeds.set(template, s);
  }
  return s;
}

/** A room record with nothing in it: no items, no coins, no exit words, no kill minute, no permNpc. */
const BARE_TEXT = JSON.stringify({ items: [], coins: { copper: 0, silver: 0, gold: 0, platinum: 0, runic: 0 } });

const bareSeeds = new WeakMap<RoomTemplate, boolean>();

/**
 * True when the room and its seed are both bare, so its record equals the seed without building it (most of the ~27k rooms;
 * SYS-platform-beta/world-snapshot-tick-hitch). Coins are compared by value: a zero-coin object with its keys in another order
 * restores to the same room.
 */
function bareAtSeed(room: Room): boolean {
  if (room.groundItems.length || room.groundHoles?.length || room.hiddenItems?.length || room.hiddenHoles?.length) return false;
  if (room.doorStates.size || room.killedMinute || (room.template.permNpc ?? 0) !== 0) return false;
  const c = room.groundCurrency;
  if (c.copper || c.silver || c.gold || c.platinum || c.runic) return false;
  const h = room.hiddenCurrency;
  if (h && (h.copper || h.silver || h.gold || h.platinum || h.runic)) return false;
  let bare = bareSeeds.get(room.template);
  if (bare === undefined) {
    bare = seedOf(room.template) === BARE_TEXT;
    bareSeeds.set(room.template, bare);
  }
  return bare;
}

/**
 * The rooms whose record differs from the data seed. `copy` false (the snapshot flush, which serialises at once) returns the
 * live arrays and objects instead of a deep copy.
 */
export function snapshotRoomStates(world: WorldState, copy = true): SavedRoom[] {
  const out: SavedRoom[] = [];
  for (const room of world.allRooms()) {
    if (bareAtSeed(room)) continue;
    const state = recordState(room);
    const text = JSON.stringify(state);
    if (text === seedOf(room.template)) continue;
    out.push({ map: room.coords.map, room: room.coords.x, state: copy ? JSON.parse(text) as RoomRecordState : state });
  }
  return out;
}
