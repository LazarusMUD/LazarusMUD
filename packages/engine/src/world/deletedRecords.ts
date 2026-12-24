import { resolveReplacement, type ContentDeletes } from "../content/contentDeletes.js";
import type { RoomCoords } from "../types/common.js";
import { roomKey, type GameData, type MonsterTemplate, type RoomTemplate } from "../types/templates.js";
import { moveDeletedRoomFloor, deletedRoomReplacement } from "./deletedRoom.js";
import { seedFloor, type FloorRoom } from "./roomContents.js";
import type { WorldState } from "./state.js";

/*
 * Monster templates, items and rooms a publish deleted, as the world's holders see them: shared by the live apply
 * (content/liveApply.ts) and the boot (world/bootRestore.ts), so a boot from a save older than the publish ends where the live
 * apply did (SYS-platform-beta/editor-older-save-deleted-records; rooms with a saved record: world/deletedRoom.ts). Vanilla data
 * deletes nothing: no delete row, no missing template, so none of this changes anything there.
 */

/** The template a deleted monster template's holders take (its delete chain followed); undefined = they despawn. */
export function monsterReplacement(gd: GameData, deletes: ContentDeletes, templateId: number): MonsterTemplate | undefined {
  const to = resolveReplacement(deletes, "monsters", String(templateId), (s) => gd.monsters.has(Number(s) as never));
  return to === undefined ? undefined : (gd.monsters.get(Number(to) as never) as MonsterTemplate | undefined);
}

/** A copy of a limited item enters the counts (the replacement's copy, a reconciled save's item). */
export function countCopy(world: WorldState, gd: GameData, itemId: number): void {
  if (gd.items.get(itemId as never)?.gameLimit) world.itemCounts.set(itemId, world.itemCounts.count(itemId) + 1);
}

/**
 * Floors, hidden slots, monster loot and gang-shop slots that hold a deleted item hold its replacement (charges = its uses); the
 * deleted item's count goes, the replacement's copy counts. An item with no replacement is left as it is (`resolveReplacement`).
 * Returns the number of copies replaced. Idempotent: a second pass finds nothing.
 */
export function replaceDeletedItems(world: WorldState, gd: GameData, deletes: ContentDeletes): number {
  let replaced = 0;
  const exists = (s: string) => gd.items.has(Number(s) as never);
  const swap = (id: number): number | null => {
    if (gd.items.has(id as never)) return null;
    const to = resolveReplacement(deletes, "items", String(id), exists);
    return to === undefined ? null : Number(to);
  };
  const swapCopy = (it: { templateId: number; charges: number }): void => {
    const to = swap(it.templateId);
    if (to === null) return;
    world.itemCounts.set(it.templateId, 0); // the deleted item's count goes with it
    it.templateId = to as never;
    it.charges = gd.items.get(to as never)?.uses ?? 0;
    countCopy(world, gd, to);
    replaced++;
  };
  for (const room of world.allRooms()) {
    let touched = false;
    for (const it of [...room.groundItems, ...(room.hiddenItems ?? [])]) {
      if (!it) continue;
      const before = it.templateId;
      swapCopy(it);
      touched ||= it.templateId !== before;
    }
    if (touched) world.touchRoom(room.coords);
  }
  for (const m of world.allMonsters()) for (const d of m.carriedDrops) swapCopy(d);
  for (const [, slots] of world.gangShops.entries()) {
    for (const s of slots) {
      if (s.itemId <= 0) continue;
      const to = swap(s.itemId);
      if (to !== null) {
        s.itemId = to;
        replaced++;
      }
    }
  }
  return replaced;
}

/** True when some publish deleted an item (the boot's item pass runs only then). */
export const anyItemDeleted = (gd: GameData): boolean => (gd.content?.deletes.rows ?? []).some((r) => r.kind === "items");

/**
 * Boot: rooms a publish deleted after the world snapshot was written (its content revision `savedRev`) whose floor was at its
 * seed, so the snapshot holds no record of them. The live apply moved that seed floor to the replacement; the boot rebuilds it
 * from the delete row's record and moves it the same way (`moveDeletedRoomFloor`). A room with a saved record (`withRecord`) is
 * the caller's (world/deletedRoom.ts); a delete row at or before `savedRev` was already in the save. No `savedRev` (a snapshot
 * written before the revision was kept) = unknown: nothing is put back, so nothing can be put back twice.
 */
export function seedLostRooms(world: WorldState, gd: GameData, savedRev: number | undefined, withRecord: ReadonlySet<string>): void {
  const rows = gd.content?.deletes.rows;
  if (savedRev === undefined || !rows?.length) return;
  const newest = new Map<string, (typeof rows)[number]>();
  for (const r of rows) if (r.kind === "rooms") newest.set(r.id, r);
  for (const [id, row] of newest) {
    if (row.rev === undefined || row.rev <= savedRev || row.before === null || withRecord.has(id)) continue;
    const [map, x] = id.split("/").map(Number);
    const coords = { map: map!, x: x!, y: 0, z: 0 } as RoomCoords;
    if (gd.rooms.has(roomKey(coords))) continue; // added back since
    const raw = JSON.parse(row.before) as { roomItems?: RoomTemplate["roomItems"]; hiddenItems?: RoomTemplate["roomItems"] };
    const from: FloorRoom & { coords: RoomCoords } = {
      coords, template: { exits: [] }, groundItems: [], groundCurrency: { copper: 0, silver: 0, gold: 0, platinum: 0, runic: 0 },
    };
    seedFloor(from, { roomItems: raw.roomItems ?? [], hiddenItems: raw.hiddenItems ?? [] });
    if (from.groundItems.length === 0 && !(from.hiddenItems ?? []).some((i) => i)) continue;
    moveDeletedRoomFloor(world, gd, from, deletedRoomReplacement(world, gd, coords));
  }
}
