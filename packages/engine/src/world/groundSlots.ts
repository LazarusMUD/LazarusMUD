/**
 * The floor's item slots as an add sees them (`_ADD_ITEM_TO_ROOM`): 17 visible + 15 hidden. A leaf, so the world's own
 * drops (hang-up, disposal, death) need not import commands/drop.ts (SYS-platform-beta/engine-runtime-import-cycles).
 */
import type { Room } from "../types/world.js";
import type { ItemInstance } from "../types/player.js";
import { hiddenSlots, visibleSlots, type Slot } from "./roomContents.js";
const VISIBLE_FLOOR_SLOTS = 17;

/**
 * `_ADD_ITEM_TO_ROOM` visible path: 17 slots (room+0x46c). An item with unlimited uses (-1) joins a slot
 * already holding its id; anything else takes a free slot. Live n4b-floor-full: the 18th apple (uses 1) is refused.
 */
export function hasVisibleSlot(room: Pick<Room, "groundItems" | "groundHoles">, item: Pick<ItemInstance, "templateId" | "charges">): boolean {
  return hasSlot(visibleSlots(room).slice(0, VISIBLE_FLOOR_SLOTS), item);
}

/** The same add on the 15 hidden slots (room+0x4d2, hidden = 1). Live 2026-10-18: a second club joined the first's slot. */
export function hasHiddenSlot(room: Pick<Room, "hiddenItems" | "hiddenHoles">, item: Pick<ItemInstance, "templateId" | "charges">): boolean {
  return hasSlot(hiddenSlots(room), item);
}

/**
 * A bare `roomitem` / `failroomitem` (id 0, block 4310's `line 1309`) matches an EMPTY item slot of the
 * room's 32 (17 visible + 15 hidden): true unless every one is held. Driven: configs/script_content_fullroom.json
 * (a floor full in only one half still has a free slot; both halves full is the one state that flips it).
 */
export function floorHasEmptySlot(room: Pick<Room, "groundItems" | "groundHoles" | "hiddenItems" | "hiddenHoles">): boolean {
  return visibleSlots(room).slice(0, VISIBLE_FLOOR_SLOTS).includes(null) || hiddenSlots(room).includes(null);
}

/** An uncharged copy stacks onto any slot of its item; else a slot must be empty. */
function hasSlot(slots: (Slot | null)[], item: Pick<ItemInstance, "templateId" | "charges">): boolean {
  return (item.charges === -1 && slots.some((s) => s?.id === item.templateId)) || slots.includes(null);
}
