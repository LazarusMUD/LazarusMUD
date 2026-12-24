import { resolveReplacement, contentDeletesFrom, type ContentDeletes } from "./contentDeletes.js";
import { gameDataMap, isMapKind, mapKey, type LivePatch, type PatchRecord } from "./livePatch.js";
import { bumpContentEpoch } from "../data/contentEpoch.js";
import { reconcileBankShops, reconcileOfflineSaves, reconcileSave, type ContentReconcileChange } from "../player/contentReconcile.js";
import type { PlayerDatabase } from "../data/database.js";
import type { Player } from "../types/player.js";
import type { RoomCoords } from "../types/common.js";
import { roomKey, type GameData, type MonsterTemplate, type RoomExit, type RoomTemplate, type ShopTemplate } from "../types/templates.js";
import type { MonsterInstance, Room } from "../types/world.js";
import type { Clock, Rng } from "../util/rng.js";
import { createRoom, type WorldState } from "../world/state.js";
import { resetExitAtBoot } from "../world/exitRelock.js";
import { putBackRoomPlaced, restoreRoomHiddenFixtures } from "../world/roomState.js";
import { admitItem, gateCarriedDrops, releaseItem } from "../world/itemLimits.js";
import { moveDeletedRoomFloor } from "../world/deletedRoom.js";
import { countCopy as countWorldCopy, monsterReplacement, replaceDeletedItems } from "../world/deletedRecords.js";
import { scheduleRestock, type RestockEntry } from "../world/shopRestock.js";
import { lineKeys } from "../world/shopStock.js";
import { spawnMonster } from "../world/spawn.js";
import { recalc } from "../world/timedEffects.js";
import { genrnd } from "../combat/resolve.js";

/*
 * Applies a publish's live patch to the running world in place (ADR-0034 rules 2-4; SYS-platform-beta/editor-p1-live-reload).
 * The caller runs it between two steps (the loop's `afterStep`), so no command or round sees half a publish.
 *
 * 1. The `GameData` maps are edited in place (same Map objects, so every holder of a map sees the new entries).
 * 2. Every holder the census found (mmud/docs/ideas/live-reload-census.md) is reconciled:
 *    - rooms: `Room.template` re-pointed; a new room is created with its boot exit pass, placed items and hidden fixtures;
 *      a changed exit gets the boot exit pass, an unchanged one keeps its state (an open door stays open); changed placed /
 *      hidden items are put back as the nightly reset does; a deleted room's players, monsters (with their population
 *      counts) and floor move to its replacement, on any map (rule 4 refuses the delete without one);
 *    - monsters: the spawn table is rebuilt; live monsters keep what they copied at spawn; a deleted template's live
 *      monsters despawn, or are replaced by a fresh spawn of the replacement in the same room;
 *    - items: floors, hidden slots, monster loot and gang-shop slots holding a deleted item hold its replacement;
 *    - shops: live lines reseeded (quantities kept by (item, copy)), restock entries rebuilt, a deleted shop forgotten,
 *      bank books moved to the replacement;
 *    - spells on live monsters follow a deleted spell's replacement;
 *    - online players: `reconcileSave` (as a login would) then the stat recompute;
 *    - caches keyed by template id: `bumpContentEpoch`.
 * 3. `gameData.content` takes the new revision and deletes, so later logins reconcile against them.
 *
 * Restart kinds (maps, world, config) are not applied; the caller reports them (`LiveApplyReport.restart`).
 */

export interface LiveApplyHost {
  world: WorldState;
  gameData: GameData;
  rng: Rng;
  clock: Clock;
  /** The shop subsystem's live restock list (rebuilt in place for every changed shop). */
  restockQueue: RestockEntry[];
  /** Moves an online player to a room (the server's silent teleport, which also refreshes their view). */
  movePlayer(player: Player, to: RoomCoords): void;
  /** The player database, for bank books at a deleted bank (absent in tests that have none). */
  playerDb?: PlayerDatabase;
}

export interface LiveApplyReport {
  rev: number;
  /** Records applied live, by kind. */
  applied: Record<string, number>;
  restart: LivePatch["restart"];
  players: (ContentReconcileChange & { player: string })[];
  roomsAdded: number;
  roomsRemoved: number;
  monstersDespawned: number;
  monstersReplaced: number;
  itemsReplaced: number;
  shopsReseeded: number;
  banksMoved: { from: number; to: number; capped: number }[];
  /** Offline saves rewritten for this publish's deletes (`reconcileOfflineSaves`). */
  offlineSaves: (ContentReconcileChange & { player: string })[];
  /** Deferred step 6 only (the live publisher, SYS-platform-beta/editor-offline-reconcile-off-tick): set when the pass failed; logins reconcile what it left (rule 6). */
  offlineFailed?: string;
}

/** The kinds a character's save holds (player/contentReconcile.ts reconcileSave). */
const SAVE_KINDS = ["items", "rooms", "spells", "races", "classes"] as const;

/** Whether the patch deletes a record a character's save can hold (so offline saves need the step-6 reconcile). */
export function deletesSaveKind(patch: LivePatch): boolean {
  return patch.records.some((r) => r.template === null && (SAVE_KINDS as readonly string[]).includes(r.kind));
}

export interface LiveApplyOptions {
  /**
   * Step 6, offline saves: `inline` (default) rewrites them here; `deferred` leaves them to the caller, which runs the pass
   * off the tick (content/livePublish.ts, player/offlineReconcilePass.ts; SYS-platform-beta/editor-offline-reconcile-off-tick).
   */
  offlineSaves?: "inline" | "deferred";
}

export function applyLivePatch(h: LiveApplyHost, patch: LivePatch, opts: LiveApplyOptions = {}): LiveApplyReport {
  const { world, gameData: gd } = h;
  const report: LiveApplyReport = {
    rev: patch.rev,
    applied: {},
    restart: patch.restart,
    players: [],
    roomsAdded: 0,
    roomsRemoved: 0,
    monstersDespawned: 0,
    monstersReplaced: 0,
    itemsReplaced: 0,
    shopsReseeded: 0,
    banksMoved: [],
    offlineSaves: [],
  };

  // ---- 1. the maps, in place; the old room templates kept for the reconcile ----
  const oldRooms = new Map<string, RoomTemplate | undefined>();
  const byKind = new Map<string, PatchRecord[]>();
  for (const r of patch.records) {
    if (!isMapKind(r.kind)) continue;
    const map = gameDataMap(gd, r.kind);
    const key = mapKey(r.kind, r.id);
    if (r.kind === "rooms") oldRooms.set(key as string, gd.rooms.get(key as string));
    if (r.template === null) map.delete(key);
    else map.set(key, r.template);
    report.applied[r.kind] = (report.applied[r.kind] ?? 0) + 1;
    const list = byKind.get(r.kind);
    if (list) list.push(r);
    else byKind.set(r.kind, [r]);
  }
  if (patch.helpTopics) {
    gd.helpTopics.splice(0, gd.helpTopics.length, ...patch.helpTopics);
    report.applied.helptopics = 1;
  }
  if (patch.abilityNames) {
    gd.abilityNames = patch.abilityNames;
    report.applied.abilitynames = 1;
  }
  if (patch.spawnMonsters) {
    gd.spawnMonsters.splice(0, gd.spawnMonsters.length, ...patch.spawnMonsters);
    report.applied.spawnmonsters = 1;
  }
  const deletes = contentDeletesFrom(patch.deletes);
  gd.content = { revision: patch.rev, deletes };
  bumpContentEpoch();

  // ---- 2. rooms ----
  const deletedRooms: Room[] = [];
  for (const r of byKind.get("rooms") ?? []) {
    const key = mapKey("rooms", r.id) as string;
    const next = r.template as RoomTemplate | null;
    const prev = oldRooms.get(key);
    const room = next ? world.getRoom(next.coords) : prev ? world.getRoom(prev.coords) : undefined;
    if (!next) {
      if (room) deletedRooms.push(room);
      continue;
    }
    if (!room) {
      const created = createRoom(next);
      world.addRoom(created);
      for (const e of [...next.exits].sort((a, b) => a.direction - b.direction)) resetExitAtBoot(world, created, e);
      floorFixtures(h, created);
      report.roomsAdded++;
      continue;
    }
    room.template = next;
    if ((prev?.controlRoom ?? 0) !== (next.controlRoom ?? 0)) room.controlRoom = next.controlRoom ?? 0;
    reconcileExits(world, room, prev?.exits ?? [], next.exits);
    if (!prev || changed(prev.placed, next.placed) || changed(prev.hiddenItems, next.hiddenItems)) floorFixtures(h, room);
    world.touchRoom(room.coords);
  }
  for (const room of deletedRooms) removeRoom(h, deletes, room, report);

  // ---- 3. monsters ----
  if (byKind.has("monsters")) {
    world.generator?.refreshSpawnTable();
    for (const r of byKind.get("monsters")!) {
      if (r.template !== null) continue;
      for (const m of world.allMonsters().filter((x) => String(x.templateId) === r.id)) replaceMonster(h, deletes, m, report);
    }
  }

  // ---- 4. items held by the world (players are reconciled below) ----
  // An item published with no game limit keeps no count: a restart drops it (bootItemCounts reads limited items only), so a
  // later publish that limits it again starts where a restart would (SYS-platform-beta/editor-live-reload-residuals).
  for (const r of byKind.get("items") ?? []) {
    const t = r.template as { gameLimit?: number } | null;
    if (t && !t.gameLimit && world.itemCounts.count(Number(r.id)) !== 0) world.itemCounts.set(Number(r.id), 0);
  }
  if ((byKind.get("items") ?? []).some((r) => r.template === null)) report.itemsReplaced += replaceDeletedItems(world, gd, deletes);

  // ---- 5. spells running on monsters ----
  if ((byKind.get("spells") ?? []).some((r) => r.template === null)) {
    const exists = (s: string) => gd.spells.has(Number(s) as never);
    for (const m of world.allMonsters()) {
      for (const s of m.activeSpells) {
        if (!s) continue;
        const to = resolveReplacement(deletes, "spells", String(s.spellId), exists);
        if (to !== undefined && to !== String(s.spellId)) s.spellId = Number(to) as typeof s.spellId;
      }
    }
  }

  // ---- 6. shops ----
  for (const r of byKind.get("shops") ?? []) {
    const id = Number(r.id);
    const shop = r.template as ShopTemplate | null;
    const before = lineKeys(world.shopStock.peek(id) ?? []);
    if (shop) world.shopStock.reseed(shop);
    else world.shopStock.forget(id);
    world.gangShops.dropSeed(id);
    rebuildRestock(h, id, before, shop);
    report.shopsReseeded++;
  }
  if (h.playerDb && (byKind.get("shops") ?? []).some((r) => r.template === null)) {
    report.banksMoved = reconcileBankShops(h.playerDb, gd);
  }
  // Offline saves holding a record this publish deleted: reconciled in the database, so offline readers see the login's view
  // (SYS-platform-beta/editor-offline-save-readers). Online players are step 7.
  // The live publisher defers it to the publish worker (`offlineSaves: "deferred"`).
  if (h.playerDb && opts.offlineSaves !== "deferred" && deletesSaveKind(patch)) {
    const online = new Set(world.allPlayers().map((p) => p.id));
    for (const c of reconcileOfflineSaves(h.playerDb, gd, online).changed) report.offlineSaves.push(...c.changes.map((x) => ({ ...x, player: c.player })));
  }

  // ---- 7. online players: what a login would do, then the stat recompute ----
  for (const p of world.allPlayers()) {
    const at = p.room;
    const changes = reconcileSave(p, gd);
    if (changes.length === 0) continue;
    for (const c of changes) {
      report.players.push({ ...c, player: p.name });
      if (c.kind === "items") {
        world.itemCounts.set(Number(c.from), 0);
        countCopy(h, Number(c.to));
      }
    }
    if (p.room !== at) {
      const to = p.room;
      p.room = at; // reconcileSave moved the save; the live move goes through the server (occupancy, the player's view)
      h.movePlayer(p, to);
    }
    recalc(gd, p);
    p.dirty = true;
    h.playerDb?.saveContentReconcileFields(p); // race and class: the regular save never writes them (editor-offline-save-readers)
  }
  return report;
}

/** A copy that became `itemId` counts against its game limit (unchecked: it replaces a copy that was already in play). */
function countCopy(h: LiveApplyHost, itemId: number): void {
  countWorldCopy(h.world, h.gameData, itemId);
}

const changed = (a: unknown, b: unknown): boolean => JSON.stringify(a ?? []) !== JSON.stringify(b ?? []);

/** The nightly reset's per-room floor steps: placed items put back, hidden fixtures restored. */
function floorFixtures(h: LiveApplyHost, room: Room): void {
  putBackRoomPlaced(room, h.gameData, (id) => admitItem(h.world, h.gameData, id), (id) => releaseItem(h.world, h.gameData, id));
  restoreRoomHiddenFixtures(room, h.gameData);
}

/** An exit removed or changed loses its runtime state; a new or changed exit gets the boot exit pass. */
function reconcileExits(world: WorldState, room: Room, before: readonly RoomExit[], after: readonly RoomExit[]): void {
  const old = new Map(before.map((e) => [e.direction, JSON.stringify(e)]));
  const now = new Set(after.map((e) => e.direction));
  for (const dir of [...room.doorStates.keys()]) if (!now.has(dir)) room.doorStates.delete(dir);
  for (const e of [...after].sort((a, b) => a.direction - b.direction)) {
    if (old.get(e.direction) === JSON.stringify(e)) continue;
    room.doorStates.delete(e.direction);
    resetExitAtBoot(world, room, e);
  }
}

/** A deleted room: its players, monsters and floor go to the replacement the publish named, then the room goes. */
function removeRoom(h: LiveApplyHost, deletes: ContentDeletes, room: Room, report: LiveApplyReport): void {
  const { world, gameData: gd } = h;
  const id = `${room.coords.map}/${room.coords.x}`;
  const toId = resolveReplacement(deletes, "rooms", id, (s) => {
    const [m, n] = s.split("/").map(Number);
    return gd.rooms.has(roomKey({ map: m!, x: n!, y: 0, z: 0 }));
  });
  const to: RoomCoords | undefined = toId
    ? (() => {
        const [m, n] = toId.split("/").map(Number);
        return { map: m!, x: n!, y: 0, z: 0 } as RoomCoords;
      })()
    : undefined;
  const dest = to ? world.getRoom(to) : undefined;
  for (const p of world.allPlayers()) {
    if (p.room.map !== room.coords.map || p.room.x !== room.coords.x) continue;
    if (to) h.movePlayer(p, to);
  }
  const gone = roomKey(room.coords);
  for (const m of world.allMonsters()) {
    // the room it counts against (recountRoomPopulations: its home, else where it stands)
    const counted = roomKey(m.homeRoom ?? m.room) === gone;
    if (counted) countPopulation(world, room, m, -1);
    if (m.homeRoom && roomKey(m.homeRoom) === gone) m.homeRoom = to;
    if (roomKey(m.room) === gone) {
      if (!dest) {
        dropMonster(h, m);
        report.monstersDespawned++;
        continue;
      }
      m.room = to!; // the same instance (its id stays taken) takes a free slot in the replacement; the old room's slots go with it
      world.relistMonster(m);
    }
    if (counted) {
      const home = world.getRoom(m.homeRoom ?? m.room);
      if (home && home !== room) countPopulation(world, home, m, 1);
    }
  }
  // the floor moves with the same rule on either map (world/deletedRoom.ts, shared with the boot); what stays behind (no
  // replacement, a non-gettable copy) leaves the counts
  moveDeletedRoomFloor(world, gd, room, dest?.coords);
  world.removeRoom(room.coords);
  report.roomsRemoved++;
}

/**
 * One monster's share of the room populations, as `recountRoomPopulations` counts it at boot: its home room's `numMons` and the
 * control room's `areaCount` (none for the home room's own permNpc). A deleted room's monsters move their share to their new home,
 * so the live counts stay what a restart's recount gives (SYS-platform-beta/editor-live-reload-residuals).
 */
function countPopulation(world: WorldState, home: Room, m: MonsterInstance, delta: 1 | -1): void {
  if (m.templateId === (home.template.permNpc ?? 0)) return;
  if (delta > 0) home.numMons = ((home.numMons ?? 0) + 1) & 0xff;
  else if ((home.numMons ?? 0) > 0) home.numMons = (home.numMons as number) - 1;
  const link = home.controlRoom ?? 0;
  if (link === 0) return;
  const control = world.getRoom({ ...home.coords, x: link } as RoomCoords);
  if (!control) return;
  if (delta > 0) control.areaCount = (control.areaCount ?? 0) + 1;
  else if ((control.areaCount ?? 0) > 0) control.areaCount = (control.areaCount as number) - 1;
}

/** A monster leaves the world with what it carried released (a despawn, not a kill: nothing drops). */
function dropMonster(h: LiveApplyHost, m: MonsterInstance): void {
  for (const d of m.carriedDrops) releaseItem(h.world, h.gameData, d.templateId);
  h.world.removeMonster(m.instanceId, true);
}

/**
 * A live monster of a deleted template: despawned, or a fresh spawn of the replacement in the same room (keeping its home). Its
 * share of the room populations goes and the fresh spawn's comes, so the counts stay what a restart's recount gives
 * (SYS-platform-beta/editor-older-save-deleted-records).
 */
function replaceMonster(h: LiveApplyHost, deletes: ContentDeletes, m: MonsterInstance, report: LiveApplyReport): void {
  const template = monsterReplacement(h.gameData, deletes, m.templateId);
  const room = m.room;
  const home = m.homeRoom;
  const homeRoom = h.world.getRoom(home ?? room); // the recount's home: the home room, else where it stands
  if (homeRoom) countPopulation(h.world, homeRoom, m, -1);
  dropMonster(h, m);
  if (!template) {
    report.monstersDespawned++;
    return;
  }
  const fresh = spawnMonster(template, room, h.rng, h.world.hasTemplateBeenKilled(template.id), 0);
  gateCarriedDrops(h.world, h.gameData, fresh); // as world/generate.ts (SYS-platform-beta/replacement-spawn-drop-gate)
  if (home) fresh.homeRoom = home;
  h.world.addMonster(fresh);
  if (homeRoom) countPopulation(h.world, homeRoom, fresh, 1);
  report.monstersReplaced++;
}

/**
 * A changed shop's restock entries, in place in the list (the drain walks it from the head): an entry whose line survived
 * (same (item, copy) key) keeps its due time at the line's new index; a removed line's entry goes; a new line with a restock
 * interval is scheduled as `_CHECK_INITIATE_RESTOCKING` schedules one and prepended, as it prepends.
 */
function rebuildRestock(h: LiveApplyHost, shopId: number, before: readonly (string | null)[], shop: ShopTemplate | null): void {
  const q = h.restockQueue;
  const lines = shop ? h.world.shopStock.lines(shop) : [];
  const after = lineKeys(lines);
  const covered = new Set<number>();
  const next: RestockEntry[] = [];
  for (const e of q) {
    if (e.shopId !== shopId) {
      next.push(e);
      continue;
    }
    const key = before[e.slot];
    const slot = key ? after.indexOf(key) : -1;
    if (slot === -1 || covered.has(slot) || lines[slot]!.restockRate === 0) continue;
    covered.add(slot);
    next.push({ ...e, slot });
  }
  for (let slot = lines.length - 1; slot >= 0; slot--) {
    const line = lines[slot]!;
    if (covered.has(slot) || line.itemId <= 0 || line.restockRate === 0 || before.includes(after[slot]!)) continue;
    const entry: RestockEntry = { shopId, slot, dueDate: 0, dueTime: 0 };
    scheduleRestock(entry, genrnd(h.rng, 1, Math.max(2, line.restockRate)), h.clock.now());
    next.unshift(entry);
  }
  q.splice(0, q.length, ...next);
}
