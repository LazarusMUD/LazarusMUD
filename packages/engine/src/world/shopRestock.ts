import type { Subsystem } from "../loop.js";
import { wallClock } from "../platform/serverZone.js";
import type { ShopTemplate } from "../types/templates.js";
import { defaultClock, defaultRng, type Clock, type Rng } from "../util/rng.js";
import type { ShopStock } from "./shopStock.js";
import { u16 } from "../util/int16.js";

/**
 * Shop stock depletion + restock (intent-sweep #8). Vanilla model, read from the
 * DLL (`_CHECK_INITIATE_RESTOCKING` @, `_RESTOCK_ITEMS` @) and
 * oracle-confirmed (depletion: Newhaven club 28→27→…; boot top-up: armed club
 * Now 20→28 = +ShopRgnNumber). In vanilla the shop record IS the live stock (ShopNow
 * lives in the shop data); the engine keeps it as world state instead (ADR-0033 rule 8):
 * these functions change the live lines `ShopStock.lines(shop)`, never the template.
 *
 * Three parts:
 *  1. **Buy decrements** `quantity` by 1 (in `commands/shop.ts`) — the ONLY per-buy
 *     stock change; buying does NOT trigger a restock.
 *  2. **Boot init** (`initShopStock`) = `_CHECK_INITIATE_RESTOCKING`, run ONCE at
 *     world load (the DLL guards it with a one-shot flag over all 200 shops):
 *       - `restockRate == 0` (interval): if `quantity < max`, roll `genrnd(1,100) <
 *         chance` → `quantity += amount` (cap max). One-time top-up; NOT scheduled.
 *       - `restockRate  > 0`: clamp over-max, then enqueue a scheduled restock at a
 *         random `genrnd(1, max(2,interval))` minutes out.
 *       - `shopType == 0xb` (ganghouse) shops are skipped entirely.
 *  3. **Scheduled drain** (`createShopRestockSubsystem`) = `_RESTOCK_ITEMS`, run every
 *     21st SLOW tick (= 10.5 min = 630 s). For each DUE queue entry: if `quantity <
 *     max`, roll `genrnd(1,100) < chance` → `quantity += amount` (cap max); then
 *     reschedule at a fixed `interval` minutes out. Entries persist and re-fire forever,
 *     mirroring the DLL's rescheduling linked list.
 *
 * SYS-movement/slow-cycle-restock-order: the boot pass PREPENDS each node to
 * `rstklist` (shops 0..199, slots 0..19), and `restock_items` walks from the head: the
 * drain visits the last-queued slot first, so the draws run shops descending, slots descending.
 * The DLL stops after 1000 nodes; the engine visits every one (owner 2026-12-28: a size limit, not
 * game content, ADR-0021). The stock world queues 867, so its draws are the same; a larger custom
 * world's lowest-numbered shops would otherwise never refill (SYS-platform-beta/restock-cap-custom-worlds). Due-ness is the DLL's: packed DOS date/time from the
 * host clock (`today()` / `now()`, local time), due when `duedate < today` or (`== today`
 * and `duetime <= now`); `schedule_restock_node` stores now + minutes on a whole minute
 * (seconds dropped), with its 31-day month carry (a due date of "April 31st" compares
 * before May 1st, so it fires at midnight). The clock is injectable (`Clock`).
 * no-finding: a regentime above 32767 (a negative int minutes in the DLL) — the data's
 * maximum is 720; a shop turned gang shop after boot — no engine path changes a shop's type.
 *
 * `genrnd(1,100)` = MajorBBS `GENRDN(1,100)` = [1,99] (exclusive top), and the DLL
 * test is a strict `<`, so `chance==100` always restocks and `chance<=1` never does.
 * Deterministic via the injectable `Rng`; time is the loop tick (1 tick = 1 s).
 */

/** GENRDN(low, high) = MajorBBS integer in [low, high). */
function genrnd(rng: Rng, low: number, high: number): number {
  return rng.roll(low, high > low ? high - 1 : low);
}

const GANGHOUSE_SHOPTYPE = 0xb;
const SLOW_TICKS = 30; // SLOW cadence (s)
const RESTOCK_EVERY_SLOW = 21; // _RESTOCK_ITEMS fires every 21st SLOW tick
export const RESTOCK_CADENCE = SLOW_TICKS * RESTOCK_EVERY_SLOW; // 630 s
const MAXLOOPS = 1000; // schedule_restock_node's carry-loop cap
const DAYSPERMON = 31; // schedule_restock_node assumes every month has 31 days

export interface RestockEntry {
  shopId: number;
  /** Index into the shop's live lines (`ShopStock.lines`, the template's compacted order). In memory only, never saved. */
  slot: number;
  /** Packed DOS date the restock is next due (bits 15-9 year-1980, 8-5 month, 4-0 day). */
  dueDate: number;
  /** Packed DOS time it is next due (bits 15-11 hour, 10-5 minute; seconds 0). */
  dueTime: number;
}

/** The host's `today()` and `now()`: packed DOS date and time of the local wall clock (the server's zone, platform/serverZone.ts). */
export function dosDateTime(epochMs: number): { date: number; time: number } {
  const d = wallClock(epochMs);
  return {
    date: ((d.year - 1980) << 9) | (d.month << 5) | d.day,
    time: (d.hour << 11) | (d.minute << 5) | (d.second >> 1),
  };
}

/** `schedule_restock_node`: now + minutes, on a whole minute, with the DLL's carries. */
export function scheduleRestock(entry: RestockEntry, minutes: number, epochMs: number): void {
  const { date, time } = dosDateTime(epochMs);
  let hour = time >> 11;
  let curmin = (time >> 5) & 0x3f;
  const addhrs = Math.trunc(minutes / 60);
  const addmin = minutes - addhrs * 60;
  let days = 0;
  curmin += addmin;
  for (let rounds = 0; curmin > 59 && rounds < MAXLOOPS; rounds++) { curmin -= 60; hour++; }
  hour += addhrs;
  for (let rounds = 0; hour > 23 && rounds < MAXLOOPS; rounds++) { hour -= 24; days++; }
  entry.dueTime = (hour << 11) + (curmin << 5);
  let dueDate = date;
  if (days > 0) {
    let year = date >> 9;
    let month = (date >> 5) & 0xf;
    let day = (date & 0x1f) + days;
    if (day > DAYSPERMON) { day -= DAYSPERMON; month++; }
    if (month > 12) { month -= 12; year++; }
    dueDate = (year << 9) + (month << 5) + day;
  }
  entry.dueDate = u16(dueDate);
}

/** `restock_items`' due test against the packed `today()` / `now()`. */
function isDue(entry: RestockEntry, today: number, now: number): boolean {
  return entry.dueDate <= today && (entry.dueTime <= now || entry.dueDate < today);
}

/**
 * Apply one restock roll to a slot: `genrnd(1,100) < chance` → `+amount` cap max.
 * Returns true when the quantity actually moved, so F-086's persistence only writes
 * on a real change — the drain visits every due entry every 10.5 minutes and most
 * visits are no-ops.
 */
function tryRestock(item: ShopTemplate["items"][number], rng: Rng): boolean {
  if (item.quantity >= item.maxQuantity) {
    if (item.quantity > item.maxQuantity) {
      item.quantity = item.maxQuantity;
      return true;
    }
    return false;
  }
  if (genrnd(rng, 1, 100) < item.restockChance) {
    const next = Math.min(item.maxQuantity, item.quantity + item.restockAmount);
    if (next === item.quantity) return false;
    item.quantity = next;
    return true;
  }
  return false;
}

/**
 * `_CHECK_INITIATE_RESTOCKING` — the one-time boot pass over every shop, in shop-number order
 * (the DLL's caller loops 0..199). Changes the live lines' quantity (interval-0 top-up / clamp)
 * and returns the scheduled restock list for the interval>0 items, HEAD FIRST: each new node is
 * prepended, as on `rstklist`. Call once at world load.
 */
export function initShopStock(
  shops: Map<number, ShopTemplate>,
  stock: ShopStock,
  rng: Rng = defaultRng,
  clock: Clock = defaultClock,
): RestockEntry[] {
  const queue: RestockEntry[] = [];
  for (const shop of [...shops.values()].sort((a, b) => a.id - b.id)) {
    if (shop.shopType === GANGHOUSE_SHOPTYPE) continue;
    const lines = stock.lines(shop); // the live lines (ADR-0033 rule 8); the template is never changed
    for (let slot = 0; slot < lines.length; slot++) {
      const item = lines[slot]!;
      if (item.itemId <= 0) continue;
      if (item.restockRate === 0) {
        // F-086: this runs AFTER hydration, on the persisted quantity — vanilla's
        // `_CHECK_INITIATE_RESTOCKING` tops up what was left, not what the DAT says.
        if (tryRestock(item, rng)) stock.record(shop.id, item);
      } else {
        if (item.quantity > item.maxQuantity) {
          item.quantity = item.maxQuantity;
          stock.record(shop.id, item);
        }
        const delayMin = genrnd(rng, 1, Math.max(2, item.restockRate)); // GENRDN(1, max(2,interval)) = [1, max(2,interval)-1]
        const entry: RestockEntry = { shopId: shop.id, slot, dueDate: 0, dueTime: 0 };
        scheduleRestock(entry, delayMin, clock.now());
        queue.unshift(entry); // node->next = rstklist; rstklist = node
      }
    }
  }
  return queue;
}

/**
 * `_RESTOCK_ITEMS` — the restock pass itself: walks the whole list from its head,
 * restocking each due entry whose shop still exists and is not a gang shop and
 * rescheduling it `interval` minutes from now. The list is shared/mutated in place.
 */
export function restockItems(
  shops: Map<number, ShopTemplate>,
  queue: RestockEntry[],
  stock: ShopStock,
  rng: Rng = defaultRng,
  clock: Clock = defaultClock,
): void {
  const epochMs = clock.now();
  const { date: today, time: now } = dosDateTime(epochMs);
  for (const entry of queue) {
    if (!isDue(entry, today, now)) continue;
    const shop = shops.get(entry.shopId);
    if (!shop || shop.shopType === GANGHOUSE_SHOPTYPE) continue; // left due, skipped again next time
    const item = stock.lines(shop)[entry.slot];
    if (item && tryRestock(item, rng)) stock.record(entry.shopId, item); // F-086
    scheduleRestock(entry, item ? item.restockRate : 0, epochMs);
  }
}

/** The every-21st-SLOW-cycle drain (`background_slow`'s restock count). */
export function createShopRestockSubsystem(
  shops: Map<number, ShopTemplate>,
  queue: RestockEntry[],
  stock: ShopStock,
  rng: Rng = defaultRng,
  clock: Clock = defaultClock,
): Subsystem {
  return {
    name: "shopRestock",
    cadence: RESTOCK_CADENCE,
    update() {
      restockItems(shops, queue, stock, rng, clock);
    },
  };
}
