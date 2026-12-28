import type { GameData } from "../types/templates.js";
import type { ItemInstance, Player } from "../types/player.js";
import type { Room } from "../types/world.js";
import type { Rng } from "../util/rng.js";
import { coinParts } from "./coins.js";
import { hiddenSlots, removeHiddenSlotCopy, writeHiddenSlots } from "./roomContents.js";
import { s16 } from "../util/int16.js";

/**
 * The hidden floor's found state (SYS-traps-picklock/search-hidden-items): SEARCH's search-mode item display finds hidden
 * slots (`foundMask`) and counts searchers, GET and the item matcher read the found bits, and `clearSearchFlags` hides them
 * again when the last searcher goes. Nothing here is saved: the boot pass zeroes both room fields.
 */

/** Hidden slot i's found bit (: a switch over slots 0-14; a slot past 14 has none). */
export const foundBit = (slot: number): number => (slot >= 0 && slot < 15 ? 1 << slot : 0);

/**
 * `clear_search_flags(plr, rm)`: a player who found something stops counting; when the room's count reaches 0
 * the found slots are hidden again. Its callers: leaving by `move_user` (the mover and a dragged player), the death in
 * `check_kill_user`, a hang-up, a suicide and the quit completion.
 */
export function clearSearchFlags(p: Player, room: Room | undefined): void {
  if (!room || !p.searched) return;
  p.searched = false;
  if ((room.searchers ?? 0) > 0) {
    room.searchers = room.searchers! - 1;
    if (room.searchers === 0) room.foundMask = 0;
  }
}

/**
 * `check_kill_user`'s own clear: once it is past the HP > 0 test it calls `clear_search_flags(plr, rm)` for any HP at or
 * below 0 (down or dead, every call, not only on the way down), before the unconscious test. The engine's `check_kill_user` sites that
 * are not `killIfDead` (monster rounds and casts, the SLOW tick's poison and bleed, spawn-time area casts) call this where the DLL does.
 */
export function clearSearchIfDown(p: Player, room: Room | undefined): void {
  if (p.hp <= 0) clearSearchFlags(p, room);
}

/**
 * `display_items_in_room(usr, NULL, 1, 1)`'s search half: the hidden coins (always listed), then one
 * genrdn(1,100) roll against (perception - 10) per filled hidden slot whose item can be picked up, in slot order. A found slot sets
 * its bit, flags the player ST_SEARCHED and adds one to the room's searchers (per item found, while `clear_search_flags`
 * takes one per player). The found items are tallied as the visible list is (copies and equal items together, entered from
 * the highest free entry, listed low to high: reverse order of finding). A slot whose item is gone from the item table is
 * emptied. Returns the text between "You notice " and " here.", or null when nothing is listed.
 */
export function searchHiddenFloor(p: Player, room: Room, gd: GameData, rng: Rng): string | null {
  const coins = coinParts(room.hiddenCurrency ?? { copper: 0, silver: 0, gold: 0, platinum: 0, runic: 0 });
  const slots = hiddenSlots(room);
  const tally: ({ name: string; id: number; count: number } | null)[] = new Array(slots.length).fill(null);
  let emptied = false;
  for (const [i, s] of slots.entries()) {
    if (!s) continue;
    const t = gd.items.get(s.id);
    if (!t) {
      slots[i] = null;
      emptied = true;
      continue;
    }
    if (!t.gettable || rng.roll(1, 99) >= s16(p.perception - 10)) continue; // genrdn(1,100) = 1..99; a 16-bit int
    room.foundMask = ((room.foundMask ?? 0) | foundBit(i)) >>> 0;
    p.searched = true;
    room.searchers = ((room.searchers ?? 0) + 1) & 0xff; // a byte: 255 + 1 wraps to 0 (driven)
    let found = false;
    let free = 0;
    for (const [j, e] of tally.entries()) {
      if (e?.id === t.id) {
        e.count += 1 + s.extra;
        found = true;
      } else if (!e) free = j;
    }
    if (!found) tally[free] = { name: t.name, id: t.id, count: 1 + s.extra };
  }
  if (emptied) writeHiddenSlots(room, slots);
  const items = tally.flatMap((e) => (e ? [e.count > 1 ? `${e.count} ${e.name}` : e.name] : []));
  const parts = [...coins, ...items];
  return parts.length ? parts.join(", ") : null;
}

/**
 * `remove_item_from_room`'s hidden half: after the visible slots, the first hidden slot whose item fits
 * the name (`ljnsame`), can be picked up, and was found by a search. One copy leaves; the last copy empties the slot and
 * clears its found bit. A fitting slot not found is passed over. The sysop debug bypass is not modelled (no-finding: the
 * engine has no sysop debug mode, as `matchGroundItemByName`).
 */
export function takeFoundHiddenItem(room: Room, gd: GameData, fits: (name: string) => boolean): ItemInstance | undefined {
  for (const [i, s] of hiddenSlots(room).entries()) {
    const t = s ? gd.items.get(s.id) : undefined;
    if (!t || !fits(t.name) || !t.gettable || ((room.foundMask ?? 0) & foundBit(i)) === 0) continue;
    const got = removeHiddenSlotCopy(room, i);
    if (got?.emptied) room.foundMask = ((room.foundMask ?? 0) & ~foundBit(i)) >>> 0;
    return got?.item;
  }
  return undefined;
}
