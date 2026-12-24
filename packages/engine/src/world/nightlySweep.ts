/**
 * NIGHTLY ROOM SWEEP — the room pass of `ljngame_mcurou` (recovered source; desk decode
 * mmud/docs/systems/nightly-cleanup.md M3, M5-M9), SYS-inventory/nightly-sweep. It runs before the per-player pass
 * (world/nightlyCleanup.ts), with nobody online, and its result is saved with the rooms (world/roomState.ts).
 *
 * THE WALK: maps from 1 until 100 maps have been counted empty; in a map, rooms from 1 until 50
 * room numbers have been missing (both counts cumulative, not "in a row"). A map counts as empty (once) when a missing
 * room comes before any room of it. On the shipped data every room is inside the walk.
 *
 * PER ROOM:
 *  - RF_GANGHOUSE (0x40) with house > 10: skipped whole. Open or closed comes from the house table (world/gangHouses.ts,
 *    SYS-gangs/ganghouse-cleanup; none given = every house closed). A CLOSED house 1-10 has its floor emptied (M5:
 *    platinum / gold / silver / copper with their hidden twins, each only when the floor coin is non-zero; runic untouched;
 *    every visible and hidden slot, no limit count given back), and a shop room whose shop is a gang shop (type 11) loses
 *    the first 10 slots and its stocker. An OPEN house (a flagged room numbered 0) loses only the
 *    visible and hidden items whose own house (183) is closed.
 *  - Not RF_GANGHOUSE, a shop room of the deed shop (type 12): each deed slot whose house is closed and whose stock is
 *    not 1 is set to 1 (restock interval and chance 0) and the house is marked evicted (M4).
 *  - ganghouse 0 (M6-M9):
 *    M6  each floor coin is added to its hidden twin (32-bit) and zeroed.
 *    M7  each visible slot whose item exists counts toward `nitems`. Not gettable: only a deed (181) goes, one copy by
 *        name. Gettable, RF_CLEANUP (0x10) room: a limited item loses copies by name while the slot has extras (at most
 *        500), an unlimited one is emptied. Gettable elsewhere: free or Del@Maint (119) and unlimited = emptied; else it
 *        is hidden unless the room places it (`placed[]`) or it has Remain Visible (154): onto a hidden slot of the same
 *        item when this slot is uncharged (extras add, so one copy is lost: `hidcounts += itemcounts`), else into the first
 *        empty hidden slot (all 15 full = it stays).
 *    M8  more than 8 counted: every gettable, unplaced, unlimited visible item priced in copper / silver, or gold up to
 *        14, is emptied.
 *    M9  RF_CLEANUP: hidden gettable items go like M7's (limited by name, unlimited emptied); then, every room, hidden
 *        gettable free / Del@Maint unlimited items are emptied.
 *
 * `remove_item_from_room` by name: the first visible slot whose item matches the name (`ljnsame`) and
 * is gettable, OR holds a deed (the `&&`/`||` slip: any deed in an earlier slot is taken whatever the name); a hidden
 * slot only once SEARCH has found it (foundmask, world/hiddenSearch.ts; the last copy clears its bit). Each copy taken
 * gives its limit count back. The emptying macros give nothing back.
 */
import type { Currency, Room } from "../types/world.js";
import type { GameData, ItemTemplate } from "../types/templates.js";
import type { WorldState } from "./state.js";
import { roomWalk } from "./roomWalk.js";
import { hiddenSlots, visibleSlots, writeHiddenSlots, writeVisible, type Slot } from "./roomContents.js";
import { ljnsame } from "../commands/items.js";
import { releaseItem } from "./itemLimits.js";
import { foundBit } from "./hiddenSearch.js";
import { GH_WHITE, houseClosed, type GangHouseNote, type GangHouseTable } from "./gangHouses.js";
import { GANG_SLOTS } from "./gangShops.js";
import { ABL_DELCLEANUP, ABL_GANGDEED, ABL_GANGITEM, ABL_KEEPVISIBLE } from "@lazarus/game-model";

const RF_CLEANUP = 0x10;
const RF_GANGHOUSE = 0x40;
const CUR_GOLD = 2;
const U32 = 0x1_0000_0000;

export interface SweepTotals {
  rooms: number;
  /** `nswept`: copies' slots moved to the hidden array (the audit line). */
  hid: number;
}

interface Floor {
  vis: (Slot | null)[];
  hid: (Slot | null)[];
  room: Pick<Room, "foundMask">;
}

function has(itm: ItemTemplate | undefined, ability: number): boolean {
  return !!itm && itm.abilities.some((a) => a.id === ability);
}

/** `remove_item_from_room(room, map, name, ...)` in the sweep (no sysop debug). False = nothing matched. */
function removeByName(floor: Floor, gd: GameData, name: string, release: (id: number) => void): boolean {
  for (let i = 0; i < floor.vis.length; i++) {
    const s = floor.vis[i];
    if (!s) continue;
    const itm = gd.items.get(s.id);
    if ((itm && ljnsame(name, itm.name) && itm.gettable) || has(itm, ABL_GANGDEED)) {
      if (s.extra > 0) s.extra--;
      else floor.vis[i] = null;
      if (itm) release(s.id);
      return true;
    }
  }
  for (let i = 0; i < floor.hid.length; i++) {
    const s = floor.hid[i];
    const itm = s ? gd.items.get(s.id) : undefined;
    if (!s || !itm || !ljnsame(name, itm.name) || !itm.gettable || ((floor.room.foundMask ?? 0) & foundBit(i)) === 0) continue;
    if (s.extra > 0) s.extra--;
    else {
      floor.hid[i] = null;
      floor.room.foundMask = (floor.room.foundMask ?? 0) & ~foundBit(i);
    }
    release(s.id);
    return true;
  }
  return false;
}

/** `while (counts[i] > 0 && n < 500) remove_item_from_room(name)`: the slot is re-read every pass. */
function removeCopies(floor: Floor, slots: (Slot | null)[], i: number, gd: GameData, itm: ItemTemplate, release: (id: number) => void): void {
  const name = itm.name.slice(0, 30);
  for (let n = 0; (slots[i]?.extra ?? 0) > 0 && n < 500; n++) removeByName(floor, gd, name, release);
}

function emptyGangHouse(room: Room, floor: Floor): void {
  const c = room.groundCurrency;
  for (const d of ["platinum", "gold", "silver", "copper"] as (keyof Currency)[]) {
    if (c[d] !== 0) {
      c[d] = 0;
      if (room.hiddenCurrency) room.hiddenCurrency[d] = 0;
    }
  }
  floor.vis.fill(null);
  floor.hid.fill(null);
}

/** M6-M9 on one ordinary room (ganghouse 0). Returns the copies' slots hidden. */
export function sweepRoom(room: Room, gd: GameData, release: (id: number) => void): number {
  const floor: Floor = { vis: visibleSlots(room), hid: hiddenSlots(room), room };
  const cleanup = (room.template.attributes & RF_CLEANUP) !== 0;
  const placed = room.template.placed ?? [];
  let hid = 0;

  // M6
  const c = room.groundCurrency;
  for (const d of ["runic", "platinum", "gold", "silver", "copper"] as (keyof Currency)[]) {
    if (c[d] !== 0) {
      const h = (room.hiddenCurrency ??= { copper: 0, silver: 0, gold: 0, platinum: 0, runic: 0 });
      h[d] = (h[d] + c[d]) % U32;
      c[d] = 0;
    }
  }

  // M7
  let nitems = 0;
  for (let i = 0; i < floor.vis.length; i++) {
    const s = floor.vis[i];
    if (!s) continue;
    const itm = gd.items.get(s.id);
    if (!itm) continue;
    nitems++;
    if (!itm.gettable) {
      if (has(itm, ABL_GANGDEED)) removeByName(floor, gd, itm.name.slice(0, 30), release);
      continue;
    }
    if (cleanup) {
      if (itm.gameLimit !== 0) removeCopies(floor, floor.vis, i, gd, itm, release);
      else floor.vis[i] = null;
    } else if ((itm.cost === 0 || has(itm, ABL_DELCLEANUP)) && itm.gameLimit === 0) {
      floor.vis[i] = null;
    } else if (!placed.includes(s.id) && !has(itm, ABL_KEEPVISIBLE)) {
      const join = s.uses === -1 ? floor.hid.findIndex((h) => h !== null && h.id === s.id) : -1;
      if (join >= 0) {
        floor.hid[join] = { id: s.id, uses: s.uses, extra: floor.hid[join]!.extra + s.extra };
        floor.vis[i] = null;
        hid++;
      } else {
        const k = floor.hid.findIndex((h) => h === null);
        if (k >= 0) {
          floor.hid[k] = { ...s };
          floor.vis[i] = null;
          hid++;
        }
      }
    }
  }

  // M8
  if (nitems > 8) {
    for (let i = 0; i < floor.vis.length; i++) {
      const s = floor.vis[i];
      if (!s) continue;
      const itm = gd.items.get(s.id);
      if (!itm || !itm.gettable || placed.includes(s.id)) continue;
      if (itm.costType > CUR_GOLD || (itm.costType === CUR_GOLD && itm.cost > 14)) continue;
      if (itm.gameLimit === 0) floor.vis[i] = null;
    }
  }

  // M9
  if (cleanup) {
    for (let i = 0; i < floor.hid.length; i++) {
      const s = floor.hid[i];
      if (!s) continue;
      const itm = gd.items.get(s.id);
      if (!itm || !itm.gettable) continue;
      if (itm.gameLimit !== 0) removeCopies(floor, floor.hid, i, gd, itm, release);
      else floor.hid[i] = null;
    }
  }
  for (let i = 0; i < floor.hid.length; i++) {
    const s = floor.hid[i];
    if (!s) continue;
    const itm = gd.items.get(s.id);
    if (itm && itm.gettable && (itm.cost === 0 || has(itm, ABL_DELCLEANUP)) && itm.gameLimit === 0) floor.hid[i] = null;
  }

  writeVisible(room, floor.vis);
  writeHiddenSlots(room, floor.hid);
  return hid;
}

/** The room pass of MCUROU over the world's rooms, in the DLL's walk order. */
export function runNightlySweep(world: WorldState, gd: GameData, houses?: GangHouseCtx): SweepTotals {
  const totals: SweepTotals = { rooms: 0, hid: 0 };
  const release = (id: number): void => releaseItem(world, gd, id);
  const ctx: GangHouseCtx = houses ?? { table: null, log: [] };
  ctx.world ??= world;
  // MCUROU counts rooms up from map 1 room 1 (50 misses, 100 empty maps); the rooms that exist, by map then room, are the same
  // 26,720 in the same order on the vanilla data (world/roomWalk.ts, SYS-platform-beta/editor-world-anchors-build).
  for (const room of roomWalk(world)) {
    totals.rooms++;
    totals.hid += nightlyRoom(room, gd, release, ctx);
  }
  return totals;
}

/** The house table for the room pass, and where it writes (the gang shops, the deed shop's stock, the log). */
export interface GangHouseCtx {
  /** null = no registered house: every house closed. */
  table: GangHouseTable | null;
  world?: Pick<WorldState, "gangShops" | "shopStock">;
  log: GangHouseNote[];
}

const ROOM_SHOP = 1;
const SHOP_GANG = 11;
const SHOP_DEED = 12;

function closed(ctx: GangHouseCtx | undefined, g: number): boolean {
  return !ctx?.table || houseClosed(ctx.table, g);
}

/** One room of the walk: the gang-house branch (M5) or the deed shop (M4), then the sweep of an ordinary room. Returns the copies' slots hidden. */
export function nightlyRoom(room: Room, gd: GameData, release: (id: number) => void, ctx?: GangHouseCtx): number {
  const house = room.template.gangHouse ?? 0;
  const shop = room.template.roomType === ROOM_SHOP ? gd.shops.get(room.template.shopNum) : undefined;
  if (room.template.attributes & RF_GANGHOUSE) {
    if (house > GH_WHITE) return 0;
    const floor: Floor = { vis: visibleSlots(room), hid: hiddenSlots(room), room };
    if (closed(ctx, house)) {
      if (house !== 0) {
        emptyGangHouse(room, floor);
        if (shop?.shopType === SHOP_GANG && ctx?.world) {
          const st = ctx.world.gangShops.get(shop);
          for (let i = 0; i < GANG_SLOTS; i++) Object.assign(st.slots[i]!, { itemId: 0, quantity: 0, restockRate: 0, restockAmount: 0 });
          st.owner = null;
          ctx.world.gangShops.save(shop);
        }
      }
    } else {
      for (const slots of [floor.vis, floor.hid]) {
        for (let i = 0; i < slots.length; i++) {
          const s = slots[i];
          const g = s ? gd.items.get(s.id)?.abilities.find((a) => a.id === ABL_GANGITEM)?.value : undefined;
          if (g !== undefined && g <= GH_WHITE && closed(ctx, g)) slots[i] = null;
        }
      }
    }
    writeVisible(room, floor.vis);
    writeHiddenSlots(room, floor.hid);
  } else if (shop?.shopType === SHOP_DEED) {
    // the deed shop's live lines (world/shopStock.ts); with no world (a bare room-pass test) there is no live stock to put back
    ctx?.world?.shopStock.lines(shop).forEach((si) => {
      const h = si.itemId ? gd.items.get(si.itemId)?.abilities.find((a) => a.id === ABL_GANGDEED)?.value : undefined;
      if (h === undefined || h > GH_WHITE || !closed(ctx, h) || si.quantity === 1) return;
      ctx?.log.push({ note: "deed back in shop", house: h });
      si.quantity = 1;
      // no-finding: interval and chance are not persisted by the engine; the shipped deed slots already hold 0 / 0 (driven read-back
      // regentime0 / regenpct0 = 0 in all 11 ganghouse-cleanup cases), so the write changes nothing on the shipped data.
      si.restockRate = 0;
      si.restockChance = 0;
      ctx?.world?.shopStock.record(shop.id, si);
      if (ctx?.table?.[h]) ctx.table[h].flags |= 1;
    });
  }
  return house === 0 ? sweepRoom(room, gd, release) : 0;
}
