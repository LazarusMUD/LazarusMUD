import { log } from "@lazarus/protocol/log";
import type { PlayerDatabase } from "../data/database.js";
import { reconcileBankShops, reconcileOfflineSaves } from "../player/contentReconcile.js";
import type { GameData } from "../types/templates.js";
import { resetMonstersIfAsked, restoreActiveMonsters } from "./activeMonsters.js";
import { deriveSpecAlive } from "./bootFill.js";
import { bootResetExits } from "./exitRelock.js";
import { recountRoomPopulations } from "./generate.js";
import { bootItemCounts, gateRoomSeeds } from "./itemLimits.js";
import type { RoomCoords } from "../types/common.js";
import { deletedRoomReplacement, moveDeletedRoomFloor } from "./deletedRoom.js";
import { anyItemDeleted, replaceDeletedItems, seedLostRooms } from "./deletedRecords.js";
import { defaultRng, type Rng } from "../util/rng.js";
import { putBackPlaced, restoreHiddenFixtures, restoreRoomStates, roomSnapshotKeepsLiveness, type SavedRoom } from "./roomState.js";
import { initShopStock, type RestockEntry } from "./shopRestock.js";
import { createRoom, type WorldState } from "./state.js";
import { fillCurrentStats } from "../player/currentStats.js";

/**
 * The boot's world restore (index.ts `boot()`): the rooms from the data, then everything the player database kept over
 * them, in boot order: room records, exits, offline saves, item counts, bank books, floor put-back, active monsters, room
 * populations, shop and gang-shop records, the shop restock schedule. One function, so a test's "fresh boot" is the boot
 * itself (SYS-platform-beta/editor-live-reload-residuals: a live apply must equal a restart on the same content).
 * `say` takes the boot's console lines.
 */
export function restoreWorldFromStore(
  world: WorldState,
  gameData: GameData,
  playerDb: PlayerDatabase,
  say: (line: string) => void = () => {},
  rng: Rng = defaultRng,
): { restockQueue: RestockEntry[] } {
  say("Populating world...");
  for (const [, template] of gameData.rooms) {
    world.addRoom(createRoom(template));
  }

  // SYS-inventory/nightly-sweep + SYS-doors/exit-state-persists: the saved room records (floors, hidden slots, coins, exit
  // words) over the data seeds, then the boot pass's exit resets (`preload_and_generate_buffers`): doors
  // relocked, found hidden exits re-hidden, timed exits re-armed with their saved word (world/roomState.ts).
  // SYS-gangs/store-and-flags: the gang records, written through from here on (world/gangs.ts).
  world.gangs.attach(playerDb.gangSink(), playerDb.loadGangs());
  const lostRooms: SavedRoom[] = [];
  const roomsRestored = restoreRoomStates(world, playerDb, lostRooms);
  bootResetExits(world);

  // SYS-inventory/limited-items(-shops): the item game-limit counts. The DLL keeps them in the item DB record, shop-BUY
  // drift included; so does the engine (`item_counts`). A DB with no snapshot yet is seeded by a recount of the saved
  // players and its floor seeds stay uncounted, as the virgin item records store 0 (SYS-inventory/boot-seed-gate).
  const hadCountSnapshot = playerDb.hasItemCountSnapshot();
  // Saves from before the current-stat columns get them first: the reconcile below may swap a running spell.
  const filled = fillCurrentStats(playerDb, gameData);
  if (filled) log("info", "current_stats_filled", { saves: filled });
  // A save that missed a publish is reconciled in the database now, so it counts what its next login will hold and every
  // offline reader sees the same (player/contentReconcile.ts reconcileOfflineSaves; no-op on vanilla).
  const offline = reconcileOfflineSaves(playerDb, gameData);
  for (const c of offline.changed) log("info", "content_save_reconciled", { name: c.player, revision: gameData.content?.revision, changes: c.changes, offline: true });
  bootItemCounts(world, gameData, playerDb, offline.players);
  // Bank books at a bank a publish deleted move to its replacement (SYS-platform-beta/editor-p1-save-content-revision).
  for (const m of reconcileBankShops(playerDb, gameData)) log("info", "content_bank_moved", m);
  // SYS-platform-beta/editor-restart-before-drain-floor: a save older than a publish that deleted a room still holds that
  // room's record, its monsters and their counts. Its floor and monsters go to the publish's replacement as the live apply
  // moved them (world/deletedRoom.ts, the same code); a room lost with no delete row releases them, with a warning, so no
  // count outlives its copy. Vanilla data never loses a room: nothing here runs.
  const unplaced = new Set<string>();
  const lostRoom = (c: RoomCoords): RoomCoords | undefined => {
    const to = deletedRoomReplacement(world, gameData, c);
    if (!to) unplaced.add(`${c.map}/${c.x}`);
    return to;
  };
  for (const { map, room: no, state } of lostRooms) {
    const coords = { map, x: no, y: 0, z: 0 } as RoomCoords;
    moveDeletedRoomFloor(world, gameData, {
      coords, template: { exits: [] }, groundItems: state.items, groundCurrency: state.coins,
      ...(state.holes ? { groundHoles: state.holes } : {}),
      ...(state.hidden ? { hiddenItems: state.hidden } : {}),
      ...(state.hiddenHoles ? { hiddenHoles: state.hiddenHoles } : {}),
      ...(state.hiddenCoins ? { hiddenCurrency: state.hiddenCoins } : {}),
    }, lostRoom(coords));
  }
  // SYS-platform-beta/editor-older-save-deleted-records: a deleted room the save holds no record of (its floor was at its seed)
  // gets the seed floor the live apply moved, from the delete row's record; then floors and hidden slots holding a deleted item
  // hold its replacement, before the put-back, as the live world held them (world/deletedRecords.ts, the live apply's code).
  if (roomsRestored) {
    seedLostRooms(world, gameData, playerDb.worldSnapshotContentRevision() ?? undefined, new Set(lostRooms.map((r) => `${r.map}/${r.room}`)));
  }
  const itemsDeleted = anyItemDeleted(gameData);
  if (itemsDeleted) replaceDeletedItems(world, gameData, gameData.content!.deletes);
  // a snapshot from before the room records were saved left the floor copies out: they go back through the gate
  if (!roomsRestored && hadCountSnapshot) gateRoomSeeds(world, gameData);
  putBackPlaced(world, gameData); // the cold start's placed-item put-back
  restoreHiddenFixtures(world, gameData); // the boot-time WCCUPDAT room hidden-item pass (D-019)

  // SYS-spawn/active-monster-persistence: the saved active monsters come back as they stood (INIT_ACTIVE). A DB with no snapshot
  // yet is a first boot: the shipped WCCACMSR.VIR is empty, so it starts with no monsters and the boot fill below populates it
  // (SYS-spawn/virgin-start-empty, owner ruling 2026-10-28).
  // The console's `world reset-monsters` makes this boot a first boot for the monsters (their carried items released first).
  if (resetMonstersIfAsked(world, gameData, playerDb)) say("  monsters reset (operator request): booting empty + fill");
  let monsterCount = 0;
  if (restoreActiveMonsters(world, gameData, playerDb, lostRoom, rng)) monsterCount = world.allMonsters().length;
  say(`  ${monsterCount} monsters restored`);
  for (const room of unplaced) {
    log("warn", "content_room_lost", { room });
    say(`  room ${room} is not in the data and no publish replaced it: its saved floor and monsters were released`);
  }
  // F-172: each boot monster counts against its home room and that room's control room.
  recountRoomPopulations(world);
  // A room snapshot from before RF_SPECALIVE was saved: the bit as a clean shutdown would have left it (SYS-spawn/specalive-home-room).
  if (!roomSnapshotKeepsLiveness(playerDb)) deriveSpecAlive(world);

  // F-086: restore persisted ShopNow FIRST. Order is part of the mechanic — vanilla's
  // `_CHECK_INITIATE_RESTOCKING` runs against the shop record's saved quantity, so the
  // boot top-up tops up WHAT WAS LEFT. Hydrating after `initShopStock` would overwrite
  // the boot restock; hydrating before is what vanilla does.
  world.shopStock.attach(playerDb, gameData.shops);
  world.gangShops.attach(playerDb); // SYS-gangs/controller-key-stock: the gang house shops' own records
  // the restored monsters' loot and the gang-shop slots holding a deleted item (the floors were done above; a second pass is a no-op there)
  if (itemsDeleted) replaceDeletedItems(world, gameData, gameData.content!.deletes);

  // #8: seed shop stock at world load (DLL `_CHECK_INITIATE_RESTOCKING`, one-time):
  // interval-0 items get an immediate top-up; interval>0 items get a scheduled restock.
  const restockQueue = initShopStock(gameData.shops, world.shopStock);
  say(`  ${restockQueue.length} shop-item restock schedules`);
  return { restockQueue };
}
