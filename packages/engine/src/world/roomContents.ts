import type { Currency, Room } from "../types/world.js";
import type { ItemInstance } from "../types/player.js";
import type { RoomCoords } from "../types/common.js";
import type { GameData, RoomItemSlot, RoomTemplate } from "../types/templates.js";

/**
 * `move_room_contents(from, map, to)` (recovered source) = the DLL's, the handler of ability 157
 *  in `_ROOM_CAST_ON_USER` (`apply_room_spell_effect`). Everything on the floor of the caster's room
 * goes to room `to` of the same map: first the coins (visible, then hidden), then every GETTABLE item, visible slots then hidden
 * slots, copy by copy through `dispose_of_item_in_room`, which tries the visible slots of `to` and, when they are
 * full, the rooms its exits lead to (at most five calls deep, skipping the remote-action and map-change exits). Items that cannot
 * be taken stay. Returns false when either room does not exist (nothing moves).
 *
 * The engine keeps a floor as a flat copy list; the DLL keeps 17 visible and 15 hidden SLOTS (item, uses, extra-copy count), and a
 * copy added with uses -1 stacks onto the first slot holding the same item (`add_item_to_room`), whatever that
 * slot's uses. The move runs on that slot view and writes the lists back in slot order, so what lands where, and what an overflow
 * loses, is the DLL's. Both views keep the room's empty-slot holes (`groundHoles` / `hiddenHoles`, below).
 *
 * Limited items: each copy leaves its room (`remove_logical_from_room`: `release`) and the add re-admits it (`add_logical_to_room`:
 * `admit`); a copy no slot anywhere takes is gone, its count released. SYS-spells/room-cast-157.
 */
export interface FloorRoom {
  coords?: RoomCoords;
  groundItems: Room["groundItems"];
  groundHoles?: Room["groundHoles"];
  hiddenItems?: Room["hiddenItems"];
  hiddenHoles?: Room["hiddenHoles"];
  groundCurrency: Currency;
  /** The hidden coins (+0x540..+0x550). Absent = none (nothing in the engine creates them yet). */
  hiddenCurrency?: Currency;
  template: { exits: { direction: number; destination: RoomCoords; type: number }[] };
}

export interface FloorHooks {
  /** `get_room_data(room, map)`. */
  room(map: number, room: number): FloorRoom | undefined;
  /** `add_logical_to_room`: false = every allowed copy of a limited item is in play. */
  admit(itemId: number): boolean;
  /** `remove_logical_from_room`. */
  release(itemId: number): void;
}

const VISIBLE_SLOTS = 17; // NROOMITEMS
const HIDDEN_SLOTS = 15; // NHIDITEMS
const NDIRS = 10;
const DISPOSE_DEPTH = 5; // `disposedepth > 5` stops the search
const EXIT_MAPCHANGE = 8; // exits `dispose_of_item_in_room` never tries: Map Change (the engine's AddOnGated) and Remote Action (12)
const EXIT_REMOTE = 12;
const DENOMS: (keyof Currency)[] = ["copper", "silver", "gold", "platinum", "runic"];
const U32 = 0x1_0000_0000;

export interface Slot {
  id: number;
  uses: number;
  extra: number; // itemcounts[i]: extra copies
}

/**
 * The slot list entry `it` joins: an extra copy marked `stacked` (written by `fromSlots`) joins the slot just before it; an
 * uncharged copy (-1) joins the slot already holding its id uncharged, unless it is marked `ownSlot`; anything else starts a slot.
 */
function joinAt(slots: (Slot | null)[], it: ItemInstance): number {
  const last = slots[slots.length - 1];
  if (it.stacked && last && last.id === it.templateId && last.uses === it.charges) return slots.length - 1;
  return it.charges === -1 && !it.ownSlot ? slots.findIndex((s) => s !== null && s.id === it.templateId && s.uses === -1) : -1;
}

function fromSlots(slots: (Slot | null)[]): ItemInstance[] {
  const out: ItemInstance[] = [];
  const uncharged = new Set<number>();
  for (const s of slots) {
    if (!s) continue;
    // a second uncharged slot of an item: the room data ships these (17/2145: item 1583 in four slots), and only
    // `add_item_to_room`'s stacking is by id, so the slot stays its own
    const own = s.uses === -1 && uncharged.has(s.id);
    if (s.uses === -1) uncharged.add(s.id);
    for (let k = 0; k <= s.extra; k++) {
      const it: ItemInstance = { templateId: s.id, charges: s.uses };
      if (k === 0 && own) it.ownSlot = true;
      if (k > 0 && (s.uses !== -1 || own)) it.stacked = true;
      out.push(it);
    }
  }
  return out;
}

/**
 * A floor half as the DLL's slot array. The engine keeps the copies in slot order (`groundItems` / `hiddenItems`) and the
 * empty slots below the highest filled one (`groundHoles` / `hiddenHoles`): `remove_item_from_room` empties
 * a slot in place and `add_item_to_room` refills the first empty one (live 2026-10-24, Inn Room: get the
 * lower of two dropped items, drop a third, and it lists between them; SYS-room-display/floor-slot-holes; the hidden half is
 * the same code, driven: hide.drivenTrace `item-first-free`). `slotOf[i]` is list entry i's slot.
 */
function slotView(list: ItemInstance[], holeList: number[] | undefined, size: number): { slots: (Slot | null)[]; slotOf: number[] } {
  const packed: Slot[] = [];
  const packedOf: number[] = [];
  for (const it of list) {
    const at = joinAt(packed, it);
    if (at >= 0) {
      packed[at].extra++;
      packedOf.push(at);
    } else {
      packedOf.push(packed.length);
      packed.push({ id: it.templateId, uses: it.charges, extra: 0 });
    }
  }
  const holes = new Set(holeList ?? []);
  const slots: (Slot | null)[] = [];
  const at: number[] = [];
  for (let k = 0; k < packed.length || slots.length < size; ) {
    if (k < packed.length && !holes.has(slots.length)) {
      at.push(slots.length);
      slots.push(packed[k++]);
    } else slots.push(null);
  }
  return { slots, slotOf: packedOf.map((k) => at[k]) };
}

function visibleView(room: Pick<FloorRoom, "groundItems" | "groundHoles">): { slots: (Slot | null)[]; slotOf: number[] } {
  return slotView(room.groundItems, room.groundHoles, VISIBLE_SLOTS);
}

function hiddenView(room: Pick<FloorRoom, "hiddenItems" | "hiddenHoles">): { slots: (Slot | null)[]; slotOf: number[] } {
  return slotView(room.hiddenItems ?? [], room.hiddenHoles, HIDDEN_SLOTS);
}

/** The filled slots back as the copy list, and the holes below the highest filled slot. */
function packSlots(slots: (Slot | null)[]): { list: ItemInstance[]; holes: number[] } {
  let top = -1;
  slots.forEach((s, i) => { if (s) top = i; });
  return { list: fromSlots(slots), holes: slots.flatMap((s, i) => (!s && i < top ? [i] : [])) };
}

/** The visible floor as its 17 slots (holes in place). */
export function visibleSlots(room: Pick<FloorRoom, "groundItems" | "groundHoles">): (Slot | null)[] {
  return visibleView(room).slots;
}

/** The hidden floor as its 15 slots (holes in place). */
export function hiddenSlots(room: Pick<FloorRoom, "hiddenItems" | "hiddenHoles">): (Slot | null)[] {
  return hiddenView(room).slots;
}

/** Writes 15 hidden slots back as the copy list and its holes. */
export function writeHiddenSlots(room: Pick<FloorRoom, "hiddenItems" | "hiddenHoles">, slots: (Slot | null)[]): void {
  const { list, holes } = packSlots(slots);
  if (room.hiddenItems) room.hiddenItems.splice(0, room.hiddenItems.length, ...list);
  else if (list.length) room.hiddenItems = list;
  if (holes.length) room.hiddenHoles = holes;
  else delete room.hiddenHoles;
}

/** A room record's item slots as the slot array: each filled slot at its index, with its extra-copy count. */
function seedSlots(seed: RoomItemSlot[], size: number): (Slot | null)[] {
  const slots: (Slot | null)[] = new Array(size).fill(null);
  seed.forEach((ri, k) => { slots[ri.slot ?? k] = { id: ri.itemId, uses: ri.uses, extra: ri.extra ?? 0 }; });
  return slots;
}

/**
 * Both floor halves from the room record, slot by slot: the record's empty slots stay holes and each slot's `itemcounts` /
 * `hidcounts` extra copies come along (the DLL plays the record as its room struct; fills the first empty slot).
 */
export function seedFloor(room: Pick<FloorRoom, "groundItems" | "groundHoles" | "hiddenItems" | "hiddenHoles">, template: Pick<RoomTemplate, "roomItems" | "hiddenItems">): void {
  writeVisible(room, seedSlots(template.roomItems, VISIBLE_SLOTS));
  writeHiddenSlots(room, seedSlots(template.hiddenItems ?? [], HIDDEN_SLOTS));
}

export function writeVisible(room: Pick<FloorRoom, "groundItems" | "groundHoles">, slots: (Slot | null)[]): void {
  const { list, holes } = packSlots(slots);
  room.groundItems.splice(0, room.groundItems.length, ...list);
  if (holes.length) room.groundHoles = holes;
  else delete room.groundHoles;
}

/**
 * `add_item_to_room(room, map, item, 0, charges)`'s slot step (the caller has already passed `add_logical_to_room`): an
 * uncharged copy stacks onto the first slot holding the item, else the first empty slot takes it. False = no free slot.
 */
export function addFloorItem(room: Pick<FloorRoom, "groundItems" | "groundHoles">, item: ItemInstance): boolean {
  const { slots } = visibleView(room);
  const stack = item.charges === -1 ? slots.findIndex((s) => s !== null && s.id === item.templateId) : -1;
  if (stack >= 0) slots[stack]!.extra++;
  else {
    const empty = slots.findIndex((s, i) => s === null && i < VISIBLE_SLOTS);
    if (empty < 0) return false;
    slots[empty] = { id: item.templateId, uses: item.charges, extra: 0 };
  }
  writeVisible(room, slots);
  return true;
}

/** `remove_item_from_room` on list entry `index`: one copy leaves its slot; the last copy leaves the slot empty in place. */
export function removeFloorItemAt(room: Pick<FloorRoom, "groundItems" | "groundHoles">, index: number): ItemInstance | undefined {
  const it = room.groundItems[index];
  if (!it) return undefined;
  const { slots, slotOf } = visibleView(room);
  const s = slots[slotOf[index]]!;
  if (s.extra > 0) s.extra--;
  else slots[slotOf[index]] = null;
  writeVisible(room, slots);
  return offFloor(it);
}

/** `add_item_to_room(room, map, item, 1, charges)`'s slot step on the 15 hidden slots, as `addFloorItem`. False = no free slot. */
export function addHiddenItem(room: Pick<FloorRoom, "hiddenItems" | "hiddenHoles">, item: ItemInstance): boolean {
  const slots = hiddenSlots(room);
  const stack = item.charges === -1 ? slots.findIndex((s) => s !== null && s.id === item.templateId) : -1;
  if (stack >= 0) slots[stack]!.extra++;
  else {
    const empty = slots.findIndex((s) => s === null);
    if (empty < 0) return false;
    slots[empty] = { id: item.templateId, uses: item.charges, extra: 0 };
  }
  writeHiddenSlots(room, slots);
  return true;
}

/**
 * `remove_item_from_room`'s hidden half on slot `slot`: one copy leaves; the last copy empties the slot in
 * place (the caller clears its found bit). Undefined = the slot is empty.
 */
export function removeHiddenSlotCopy(room: Pick<FloorRoom, "hiddenItems" | "hiddenHoles">, slot: number): { item: ItemInstance; emptied: boolean } | undefined {
  const { slots, slotOf } = hiddenView(room);
  const s = slots[slot];
  const at = slotOf.lastIndexOf(slot);
  if (!s || at < 0) return undefined;
  const item = offFloor(room.hiddenItems![at]);
  const emptied = s.extra === 0;
  if (emptied) slots[slot] = null;
  else s.extra--;
  writeHiddenSlots(room, slots);
  return { item, emptied };
}

/** Empties every hidden slot whose item matches (a script `clearitem`), in place. Returns the copies removed. */
export function clearHiddenItems(room: Pick<FloorRoom, "hiddenItems" | "hiddenHoles">, match: (id: number) => boolean): ItemInstance[] {
  const slots = hiddenSlots(room);
  const gone = (room.hiddenItems ?? []).filter((it) => match(it.templateId)).map(offFloor);
  writeHiddenSlots(room, slots.map((s) => (s && match(s.id) ? null : s)));
  return gone;
}

/** A copy leaving the floor drops its slot markers. */
function offFloor({ stacked: _, ownSlot: __, ...it }: ItemInstance): ItemInstance {
  return it;
}

/** Empties every visible slot whose item matches (a script `clearitem`), in place. Returns the copies removed. */
export function clearFloorItems(room: Pick<FloorRoom, "groundItems" | "groundHoles">, match: (id: number) => boolean): ItemInstance[] {
  const { slots } = visibleView(room);
  const gone = room.groundItems.filter((it) => match(it.templateId)).map(offFloor);
  writeVisible(room, slots.map((s) => (s && match(s.id) ? null : s)));
  return gone;
}

interface Floor {
  room: FloorRoom;
  vis: (Slot | null)[];
  hid: (Slot | null)[];
}

/**
 * `add_item_to_room(room, map, item, 0, charges)` (visible): `add_logical_to_room`, then the stack (charges -1 onto any slot of
 * the item) or the first empty slot; no slot = the copy is taken back. Returns the slot or -1.
 */
function addVisible(floor: Floor, hooks: FloorHooks, item: number, charges: number): number {
  if (!hooks.admit(item)) return -1;
  const slots = floor.vis;
  if (charges === -1) {
    const at = slots.findIndex((s) => s !== null && s.id === item);
    if (at >= 0) {
      slots[at]!.extra++;
      return at;
    }
  }
  const empty = slots.findIndex((s) => s === null);
  if (empty >= 0) {
    slots[empty] = { id: item, uses: charges, extra: 0 };
    return empty;
  }
  hooks.release(item);
  return -1;
}

function floorOf(floors: Map<FloorRoom, Floor>, rm: FloorRoom): Floor {
  let f = floors.get(rm);
  if (!f) {
    f = { room: rm, vis: visibleView(rm).slots, hid: hiddenSlots(rm) };
    floors.set(rm, f);
  }
  return f;
}

/**
 * `dispose_of_item_in_room(room, map, item, charges)`: the room's visible slots (the source calls the add twice
 * the second identical), else each exit's room in direction order, depth-limited. Rooms are loaded as `floors` views of the live lists.
 */
function dispose(floors: Map<FloorRoom, Floor>, hooks: FloorHooks, map: number, roomNo: number, item: number, charges: number, depth: { n: number }): boolean {
  const rm = hooks.room(map, roomNo);
  if (!rm || depth.n > DISPOSE_DEPTH) return false;
  depth.n++;
  try {
    if (addVisible(floorOf(floors, rm), hooks, item, charges) !== -1) return true;
    const exits = Array.from({ length: NDIRS }, (_, d) => rm.template.exits.find((e) => e.direction === d));
    for (const e of exits) {
      if (!e || e.destination.x === 0 || e.type === EXIT_MAPCHANGE || e.type === EXIT_REMOTE) continue;
      if (dispose(floors, hooks, map, e.destination.x, item, charges, depth)) return true;
    }
    return false;
  } finally {
    depth.n--;
  }
}

/**
 * `move_room_contents` (header above). `toMap` is the content editor's addition (SYS-platform-beta/editor-live-reload-residuals):
 * a room deleted by a publish whose replacement is on another map moves its floor there with the same rule, the overflow
 * following the replacement's exits on its own map. The DLL's caller (ability 157) moves within one map and leaves it out.
 */
export function moveRoomContents(gd: GameData, hooks: FloorHooks, map: number, fromNo: number, toNo: number, toMap = map): boolean {
  const from = hooks.room(map, fromNo);
  const to = hooks.room(toMap, toNo);
  if (!from || !to) return false;
  // the coins: added to the other room, then zeroed here (one room: they vanish)
  const move = (src: Currency | undefined, dst: Currency | undefined): void => {
    for (const d of DENOMS) {
      if (dst) dst[d] = (dst[d] + (src?.[d] ?? 0)) % U32;
      if (src) src[d] = 0;
    }
  };
  move(from.groundCurrency, to.groundCurrency);
  if (from.hiddenCurrency || to.hiddenCurrency) {
    if (!to.hiddenCurrency) to.hiddenCurrency = { copper: 0, silver: 0, gold: 0, platinum: 0, runic: 0 };
    move(from.hiddenCurrency, to.hiddenCurrency);
  }
  const floors = new Map<FloorRoom, Floor>();
  const src = floorOf(floors, from);
  floorOf(floors, to);
  const depth = { n: 0 };
  const sweep = (slots: (Slot | null)[]): void => {
    for (let i = 0; i < slots.length; i++) {
      const s = slots[i];
      if (!s) continue;
      const itm = gd.items.get(s.id);
      if (!itm || !itm.gettable) continue;
      // `j < itemcounts[i] + 1` is re-read every pass; a stack that grows under it (one room) never ends in the DLL: guarded
      // no-finding: a room cannot name itself (census: no shipped 157 value or roll range holds its own room)
      for (let j = 0, guard = 0; j < s.extra + 1 && guard < 100_000; j++, guard++) {
        hooks.release(s.id);
        dispose(floors, hooks, toMap, toNo, s.id, s.uses, depth);
      }
      slots[i] = null;
    }
  };
  sweep(src.vis);
  sweep(src.hid);
  for (const f of floors.values()) {
    writeVisible(f.room, f.vis);
    if (f.room.hiddenItems) writeHiddenSlots(f.room, f.hid);
  }
  return true;
}
