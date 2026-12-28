/**
 * ITEM GAME LIMITS — the DLL's per-item world count (item record +0x2f0) and the gate over it.
 * SYS-inventory/limited-items (F-181); census in mmud/docs/systems/inventory.md "Item game limits".
 *
 * `_ADD_LOGICAL_TO_USER/ROOM/MONSTER` admit a copy while `count < gameLimit` (item +6, unsigned
 * words) and bump the count; a limit of 0 admits without counting. `_REMOVE_LOGICAL_FROM_*` decrement it (never below 0:
 * at 0 the DLL only logs). Every place a copy changes hands calls the pair, so the count is the number of copies held by
 * players, rooms and monsters together. The DLL keeps one row per copy in a Btrieve table (owner type, owner id) and the
 * count in the item DB record; the engine keeps the count alone: the rows only serve the sysop refresh pass
 * (`_BEGIN_REFRESHING_LIMITED_ITEMS`), which is not modelled (SYS-sysop/refresh-limited-items).
 *
 * RESTART REGIME (SYS-inventory/limited-items-shops, owner ruling 2026-10-23). The DLL's count survives a restart because
 * it lives in the item DB record, and so does the shop-BUY drift it carries (`buy_item` removes a shop-room row that the
 * shop's stock never had, so the count sinks one copy per purchase). The engine persists the count the
 * same way: `item_counts` in the player DB, written by `flushItemCounts` (a subsystem pass, and every shutdown path)
 * and read back by `bootItemCounts`. The floors (world/roomState.ts) and the active monsters are saved in the same
 * transaction, so their copies stay counted, as in the DLL. Only a store that does not keep them loses them, and then
 * the boot seeds go through the gate again (`gateRoomSeeds`, `gateCarriedDrops`): there the snapshot is the count minus
 * the copies on floors or carried by monsters, or a boot would find a seed's own copy already counted and refuse it.
 * A DB with no snapshot (first boot after this change) is seeded by the old recount from the saved players.
 */
import type { GameData } from "../types/templates.js";
import type { Player } from "../types/player.js";
import type { MonsterInstance } from "../types/world.js";
import type { WorldState } from "./state.js";
import type { Subsystem } from "../loop.js";
import { snapshotActiveMonsters, type SavedMonster } from "./activeMonsters.js";
import { snapshotRoomStates, type SavedRoom } from "./roomSnapshot.js";
import { hiddenSlots, visibleSlots, writeHiddenSlots, writeVisible, type Slot } from "./roomContents.js";

/** The world count per item id, `item+0x2f0`. */
export class ItemCounts {
  private counts = new Map<number, number>();
  /** True when a count changed since the last `flushItemCounts` (the persisted snapshot is behind). */
  dirty = false;

  /** Copies currently counted for the item (0 when never counted). */
  count(itemId: number): number {
    return this.counts.get(itemId) ?? 0;
  }

  /** Seed a count directly (boot recount, the driven rig's stored counts). */
  set(itemId: number, n: number): void {
    if (n > 0) this.counts.set(itemId, n);
    else this.counts.delete(itemId);
    this.dirty = true;
  }

  clear(): void {
    this.counts.clear();
    this.dirty = true;
  }

  /** Every non-zero count, for tests and logs. */
  entries(): [number, number][] {
    return [...this.counts];
  }

  /**
   * `_ADD_LOGICAL_TO_*`: limit 0 is admitted with no count; otherwise admitted (and counted) only while
   * `count < gameLimit`. False = refused, nothing counted.
   */
  addLogical(itemId: number, gameLimit: number): boolean {
    if (gameLimit === 0) return true;
    const n = this.count(itemId);
    if (n >= gameLimit) return false;
    this.counts.set(itemId, n + 1);
    this.dirty = true;
    return true;
  }

  /** `_REMOVE_LOGICAL_FROM_*`: one fewer, never below 0 (the DLL's `remlogicaluseritem?` log case). */
  removeLogical(itemId: number): void {
    const n = this.count(itemId);
    if (n > 1) this.counts.set(itemId, n - 1);
    else this.counts.delete(itemId);
    if (n > 0) this.dirty = true;
  }
}

/**
 * The item's `gameLimit` as the gate reads it. A world or game data without the item table (partial test doubles) has no
 * limits: those callers never touch `world.itemCounts`.
 */
function limitOf(gameData: GameData, itemId: number): number {
  return gameData.items?.get(itemId)?.gameLimit ?? 0;
}

/** `_ADD_LOGICAL_TO_*` for one copy of `itemId`: false = refused by the item's game limit. */
export function admitItem(world: WorldState, gameData: GameData, itemId: number): boolean {
  const limit = limitOf(gameData, itemId);
  return limit === 0 || world.itemCounts.addLogical(itemId, limit);
}

/** `_REMOVE_LOGICAL_FROM_*` for one copy of `itemId` (a no-op for an unlimited item, which holds no count). */
export function releaseItem(world: WorldState, gameData: GameData, itemId: number): void {
  if (limitOf(gameData, itemId) !== 0) world.itemCounts.removeLogical(itemId);
}

/** Every item instance a player holds: carry slots, worn slots, the wielded weapon. */
export function playerItemIds(player: Pick<Player, "inventory" | "equipment" | "weapon" | "keyRing">): number[] {
  const ids: number[] = [];
  // a worn key-ring item (slot 0xff, commands/items.ts RING_HIT) is its ring copy, counted once (fixtures/key-ring-wear.json)
  for (const it of [...player.inventory, ...player.equipment, player.weapon, ...(player.keyRing ?? [])]) if (it && it.slot !== 0xff) ids.push(it.templateId);
  return ids;
}

/** A character leaves the world with its items (reroll's delete): their copies stop counting. */
export function releasePlayerItems(world: WorldState, gameData: GameData, player: Pick<Player, "inventory" | "equipment" | "weapon">): void {
  for (const id of playerItemIds(player)) releaseItem(world, gameData, id);
}

/**
 * Boot, step 1: the durable owners. Counts are recomputed from the saved players, with no gate (a recount, not an add:
 * a record holding more copies than the limit keeps them all).
 */
export function recountPlayerItems(world: WorldState, gameData: GameData, players: Iterable<Pick<Player, "inventory" | "equipment" | "weapon">>): void {
  world.itemCounts.clear();
  for (const player of players) {
    for (const id of playerItemIds(player)) {
      const limit = limitOf(gameData, id);
      if (limit !== 0) world.itemCounts.set(id, world.itemCounts.count(id) + 1);
    }
  }
}

/**
 * Boot, legacy migration only: a count snapshot written before the room records were saved left out the floor copies
 * (`persistableCounts` with floorsKept false), so with no room records those seeds go back through the gate, visible and
 * hidden, slot by slot. A refused copy empties its slot in place and the seeded holes stay. Runs after the counts are loaded.
 * A boot with no snapshot at all does not gate: the DLL plays the floor as stored and the count as stored (item +0x2F0;
 * every limit-flagged item in the virgin WCCITEMS.VIR stores 0), and only the placed-item put-back counts.
 */
export function gateRoomSeeds(world: WorldState, gameData: GameData): void {
  const gate = (s: Slot | null): Slot | null => {
    if (!s) return s;
    let kept = 0;
    for (let k = 0; k <= s.extra; k++) if (admitItem(world, gameData, s.id)) kept++;
    return kept ? { ...s, extra: kept - 1 } : null;
  };
  for (const room of world.allRooms()) {
    writeVisible(room, visibleSlots(room).map(gate));
    if (room.hiddenItems?.length) writeHiddenSlots(room, hiddenSlots(room).map(gate));
  }
}

/**
 * `_GENERATE_MONSTER`'s carry loop: the drop roll has already been drawn (it is drawn BEFORE the gate
 * so the RNG stream is unchanged); a kept item then goes through `_ADD_LOGICAL_TO_MONSTER` and a refusal empties that
 * carry slot. An item with no record empties its slot too (`get_item_data` NULL, generate_monster; vanilla's
 * saracen commander 602 lists item 2078, which does not exist). Call on a freshly spawned instance, before it is added to the world.
 */
export function gateCarriedDrops(world: WorldState, gameData: GameData, monster: Pick<MonsterInstance, "carriedDrops">): void {
  monster.carriedDrops = monster.carriedDrops.filter((d) => gameData.items.has(d.templateId) && admitItem(world, gameData, d.templateId));
}

/** The persistence seam (`PlayerDatabase` satisfies it structurally): one snapshot of the world counts, replaced whole. */
export interface ItemCountStore {
  /** True once a snapshot has been written (an empty one counts: no limited item was in play). */
  hasItemCountSnapshot(): boolean;
  loadItemCounts(): Iterable<[number, number]>;
  saveItemCounts(entries: [number, number][]): void;
  /**
   * SYS-spawn/active-monster-persistence: the counts and the active monsters written in one transaction, so the two
   * snapshots always agree on the copies the monsters carry. A store without it keeps the old counts-only snapshot.
   */
  saveWorldSnapshot?(entries: [number, number][], monsters: SavedMonster[], rooms?: SavedRoom[], contentRevision?: number | null): void;
}

/**
 * Boot, step 1 (replaces the bare recount): the stored counts, drift included. A store with no snapshot yet (a DB from before
 * the counts were persisted, or no store at all) falls back to `recountPlayerItems`; the first flush then writes the snapshot.
 * A stored item whose limit is now 0 (the data changed) is dropped.
 */
export function bootItemCounts(
  world: WorldState, gameData: GameData, store: ItemCountStore | null,
  players: Iterable<Pick<Player, "inventory" | "equipment" | "weapon">>,
): void {
  if (!store?.hasItemCountSnapshot()) {
    recountPlayerItems(world, gameData, players);
    return;
  }
  world.itemCounts.clear();
  for (const [id, n] of store.loadItemCounts()) if (limitOf(gameData, id) !== 0) world.itemCounts.set(id, n);
  world.itemCounts.dirty = false;
}

/**
 * The counts as the DLL's item record would keep them across the engine's restart: every counted copy except the ones the
 * engine loses at a restart (floors, hidden items), which boot re-seeds through the gate. `monstersKept`: the monsters are
 * persisted with the counts (SYS-spawn/active-monster-persistence), so their carried copies stay counted, as in the DLL;
 * without it they are lost too and boot re-gates them. `floorsKept`: the same for the room records (world/roomState.ts).
 */
export function persistableCounts(world: WorldState, gameData: GameData, monstersKept = false, floorsKept = false): [number, number][] {
  const lost = new Map<number, number>();
  const tally = (items: readonly { templateId: number }[] | undefined): void => {
    for (const it of items ?? []) if (limitOf(gameData, it.templateId) !== 0) lost.set(it.templateId, (lost.get(it.templateId) ?? 0) + 1);
  };
  if (!floorsKept) for (const room of world.allRooms()) {
    tally(room.groundItems);
    tally(room.hiddenItems);
  }
  if (!monstersKept) for (const monster of world.allMonsters()) tally(monster.carriedDrops);
  const out: [number, number][] = [];
  for (const [id, n] of world.itemCounts.entries()) {
    const kept = n - (lost.get(id) ?? 0);
    if (kept > 0) out.push([id, kept]);
  }
  return out;
}

/**
 * Write the snapshot when a count changed since the last one. A store that keeps the active monsters too always gets both
 * together, and `force` writes them even when no count changed (the monsters move and fight all the time; shutdown and the
 * restart force the final write).
 */
export function flushItemCounts(world: WorldState, gameData: GameData, store: ItemCountStore, force = false): void {
  if (!world.itemCounts.dirty && !(force && store.saveWorldSnapshot)) return;
  if (store.saveWorldSnapshot) {
    store.saveWorldSnapshot(persistableCounts(world, gameData, true, true), snapshotActiveMonsters(world), snapshotRoomStates(world, false), gameData.content?.revision ?? null);
  }
  else store.saveItemCounts(persistableCounts(world, gameData));
  world.itemCounts.dirty = false;
}

/** Ticks between the forced world snapshots (counts + active monsters) when no count changed. */
export const MONSTER_SNAPSHOT_TICKS = 60;

/** A pass every few ticks: the snapshot is written at a quiet moment, when an item in transit is back in its new owner's hands. */
export function createItemCountsSubsystem(world: WorldState, gameData: GameData, store: ItemCountStore): Subsystem {
  let sinceForced = 0;
  return {
    name: "itemCounts",
    cadence: 5,
    update: () => {
      sinceForced += 5;
      const force = sinceForced >= MONSTER_SNAPSHOT_TICKS;
      if (force) sinceForced = 0;
      flushItemCounts(world, gameData, store, force);
    },
  };
}
