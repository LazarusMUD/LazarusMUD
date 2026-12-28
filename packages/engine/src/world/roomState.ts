/**
 * ROOM STATE ACROSS A RESTART — SYS-inventory/nightly-sweep (persisted floors) and SYS-doors/exit-state-persists.
 *
 * The DLL keeps a room's run-time state IN its room record (WCCMP001, `rm->changed` = the cache slot is dirty) and writes
 * it back through the background saves and FINROU's `save_buffers(0)`: the 17 visible
 * slots (item, uses, extra copies), the 15 hidden ones, the floor coins and the hidden coins, and every exit word. So a
 * dropped item, a stash, the night's sweep and a door left open all outlive a restart. What does NOT survive is the
 * relock queue (memory only). The cold start then runs over the restored records (`preload_and_generate_buffers`
 * state INIT_ROOMS, `reinit == 0`): it puts back a missing placed item (`putBackPlaced`, below) and
 * resets the exits by type (world/exitRelock.ts `bootResetExits`: doors / gates / key doors locked, a found hidden exit
 * re-hidden, a trap re-armed, a timed exit re-armed with its saved word kept). It never touches the floors.
 *
 * The engine saves the rooms whose state differs from their data seed (`createRoom`) with the world snapshot (item counts,
 * active monsters, rooms in one transaction), and restores them at boot before the exit pass. A room with no saved row is
 * at its seed. Regime note: the DLL's pass is sliced (INITRATE 195 records per kick of 2 fast ticks, this install's MCV),
 * so for up to ~79 minutes after a boot (live, session 114) a room not reached yet still shows its saved exits (session 111:
 * the Inner Gate pair booted open); the engine resets every room at once (SYS-inventory/boot-pass-window).
 */
import type { Room } from "../types/world.js";
import type { GameData } from "../types/templates.js";
import type { WorldState } from "./state.js";
import { addFloorItem, hiddenSlots, writeHiddenSlots } from "./roomContents.js";
import { admitItem, releaseItem } from "./itemLimits.js";
import type { RoomStateStore, SavedRoom } from "./roomSnapshot.js";
import { ABL_VISIBLEPLACED } from "@lazarus/game-model";
export { recordState, roomSnapshotKeepsLiveness, ROOM_SNAPSHOT_VERSION, snapshotRoomStates } from "./roomSnapshot.js";
export type { RoomRecordState, RoomStateStore, SavedRoom } from "./roomSnapshot.js";

/** Boot: the saved records over the seeded rooms. False = no snapshot yet (the rooms stay at their seeds). */
export function restoreRoomStates(world: WorldState, store: RoomStateStore | null, lost?: SavedRoom[]): boolean {
  if (!store?.hasRoomSnapshot()) return false;
  for (const saved of store.loadRoomStates()) {
    const { map, room: no, state } = saved;
    const room = world.getRoom({ map, x: no, y: 0, z: 0 });
    if (!room) {
      lost?.push(saved); // the data lost the room (a publish deleted it): the caller moves or releases its floor (world/deletedRoom.ts)
      continue;
    }
    room.groundItems = state.items;
    if (state.holes) room.groundHoles = state.holes;
    else delete room.groundHoles;
    if (state.hidden) room.hiddenItems = state.hidden;
    else delete room.hiddenItems;
    if (state.hiddenHoles) room.hiddenHoles = state.hiddenHoles;
    else delete room.hiddenHoles;
    room.groundCurrency = state.coins;
    if (state.hiddenCoins) room.hiddenCurrency = state.hiddenCoins;
    else delete room.hiddenCurrency;
    room.doorStates = new Map(state.exits ?? []);
    room.killedMinute = state.lastKill ?? 0;
    if (state.specAlive !== undefined) room.specAlive = state.specAlive;
  }
  return true;
}


/**
 * The cold start's put-back, per room in walk order: each placed item that lies in neither the visible
 * nor the hidden slots is added again with the item's own charges, visible when it has Visible Placed Item (138) or can be
 * picked up, else hidden (`add_item_to_room`: the limit gate, an uncharged copy stacks, else the first empty slot).
 */
export function putBackPlaced(world: WorldState, gd: GameData): void {
  const rooms = world.allRooms().sort((a, b) => a.coords.map - b.coords.map || a.coords.x - b.coords.x);
  const admit = (id: number): boolean => admitItem(world, gd, id);
  const release = (id: number): void => releaseItem(world, gd, id);
  for (const room of rooms) putBackRoomPlaced(room, gd, admit, release);
}

/** `putBackPlaced` for one room, with the limit gate given (`add_logical_to_room` / `remove_logical_from_room`). */
export function putBackRoomPlaced(room: Room, gd: GameData, admit: (id: number) => boolean, release: (id: number) => void): void {
  for (const id of room.template.placed ?? []) {
    if (room.groundItems.some((it) => it.templateId === id) || room.hiddenItems?.some((it) => it.templateId === id)) continue;
    const itm = gd.items.get(id);
    if (!itm) continue;
    if (!admit(id)) continue;
    const copy = { templateId: id, charges: itm.uses };
    const visible = itm.abilities.some((a) => a.id === ABL_VISIBLEPLACED) || itm.gettable;
    let placedOk: boolean;
    if (visible) placedOk = addFloorItem(room, copy);
    else {
      // not in the room, so no slot to stack on: the first empty hidden slot
      const slots = hiddenSlots(room);
      const k = slots.findIndex((s) => s === null);
      if (k >= 0) {
        slots[k] = { id, uses: copy.charges, extra: 0 };
        writeHiddenSlots(room, slots);
      }
      placedOk = k >= 0;
    }
    if (!placedOk) release(id);
  }
}


/**
 * The boot-time WCCUPDAT updater's room hidden-item pass (`apply_room_update`, recovered source
 * SYS-data-extraction/updat-extract, D-019): `_CHECK_BEGIN_UPDATING` re-applies every update record on each boot, and a
 * room record holding any hidden item always counts as changed. For each hidden item of the record that
 * cannot be picked up, in record slot order, the room's 15 hidden slots are scanned until it is found, emptying on the way
 * every slot whose item no longer exists or is a gettable item with no copy limit (uses -1); not found, it goes in the
 * first free slot with the record's uses. Gettable hidden items of the record are never added. No limit gate (a direct
 * slot write; every shipped hidden fixture has limit 0).
 *
 * Everything else the updater does to a booted snapshot is a no-op (FAITHFULNESS-0 audit, s257): every type-3 record equals
 * its VIR row (s228), the flags it realigns (Protected / Patrol / Owned / Gang House) are written by nothing else in the
 * DLL, the relock is `bootResetExits`, and the other record kinds keep their run-time fields (item `active`, monster
 * `curalive` / kill time, shop quantities) and are copied only when they differ from a DB that already holds them. So this
 * pass is the whole updater the engine needs: it puts back a fixture a script `clearitem` took (1:3437 Rubbish Room's four
 * hidden checks after `pull lever`; 1:164's and 17:2587's are placed too, so `putBackPlaced` already restores them, into a
 * hidden slot either way). The updater and the room walk run in polled slices whose interleave is host pacing (ADR-0015):
 * the end state is the same in either order for every shipped fixture (none has ability 138). The slot's `extra` count is
 * not the updater's to touch: an emptied slot loses it here (no-finding: no shipped hidden fixture slot carries extra copies).
 */
export function restoreHiddenFixtures(world: WorldState, gd: GameData): void {
  for (const room of world.allRooms()) restoreRoomHiddenFixtures(room, gd);
}

/** `restoreHiddenFixtures` for one room. */
export function restoreRoomHiddenFixtures(room: Room, gd: GameData): void {
  const want = [...(room.template.hiddenItems ?? [])].sort((a, b) => (a.slot ?? 0) - (b.slot ?? 0));
  if (want.length === 0) return;
  const slots = hiddenSlots(room);
  let dirty = false;
  for (const h of want) {
    if (!h.itemId) continue;
    const itm = gd.items.get(h.itemId);
    if (!itm || itm.gettable) continue;
    let found = false;
    for (let j = 0; !found && j < slots.length; j++) {
      const s = slots[j];
      if (!s) continue;
      if (s.id === h.itemId) {
        found = true;
        continue;
      }
      const t = gd.items.get(s.id);
      if (!t || (t.gettable && !t.gameLimit)) {
        slots[j] = null;
        dirty = true;
      }
    }
    if (!found) {
      const k = slots.findIndex((x) => x === null);
      if (k >= 0) {
        slots[k] = { id: h.itemId, uses: h.uses, extra: 0 };
        dirty = true;
      }
    }
  }
  if (dirty) writeHiddenSlots(room, slots);
}
