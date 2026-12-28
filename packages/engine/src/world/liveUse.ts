import { roomId, type ContentKind } from "@lazarus/game-model";
import type { LiveUse } from "../content/xref.js";
import type { GameData } from "../types/templates.js";
import type { Player } from "../types/player.js";
import Database from "better-sqlite3";
import { rowToPlayer, selectAllPlayerRows, selectBankHoldersByShop, type PlayerDatabase } from "../data/database.js";
import { playerItemIds } from "./itemLimits.js";
import { reconcileDataFrom, reconcileSave, reconcileView, type ReconcileView } from "../player/contentReconcile.js";
import type { WorldState } from "./state.js";
import type { MonsterInstance, Room } from "../types/world.js";

/*
 * What live and saved state still points at a content record (ADR-0034 rule 4; SYS-platform-beta/editor-p1-xref-checker):
 * the world side of `LiveUse`, which `checkDeletes` (content/xref.ts) asks before a draft may delete a record without
 * naming its replacement. Built once per check: one pass over the world indexes every holder.
 *
 * Holders, per kind (census s563):
 *  - items: what a player carries, wears, wields or keeps on the key ring (online, and every saved character: rule 6
 *    swaps a deleted item at their next login, so it needs the replacement too); room floors and hidden items; a live
 *    monster's rolled loot; a gang shop's owner-stocked slots. Ordinary shop lines are template refs (the store's
 *    `refs` graph already reports them), so they are not counted here.
 *  - monsters: live instances of the template (they copied its stats at spawn, ADR-0034 rule 3).
 *  - rooms: a player standing or logged off there; a live monster there; items on its floor.
 *  - spells: a player's spellbook and running spells; a monster's running spells.
 *  - races, classes: every character of that race or class.
 *  - shops: bank balances kept at that bank (`bankShops`).
 *  - textblocks: nothing. Scripts run to the end inside one command (quests/script.ts), so no block is "in progress"
 *    across a publish boundary; refs to blocks are the store's job.
 */

/** The parts of the world a census reads (a `WorldState`, or saved state shaped like one: `savedStateUseIndex`). */
export interface LiveUseWorld {
  allPlayers(): Player[];
  allRooms(): Iterable<Pick<Room, "groundItems" | "hiddenItems"> & { template: { coords: { map: number; x: number } } }>;
  allMonsters(): Iterable<Pick<MonsterInstance, "templateId" | "room" | "carriedDrops" | "activeSpells">>;
  gangShops: { entries(): Iterable<[number, readonly { itemId: number; quantity: number }[]]> };
}

export interface LiveUseSources {
  world: LiveUseWorld;
  gameData?: Pick<GameData, "items">;
  /** Saved characters who are not online (`PlayerDatabase.loadAllRows` + `rowToPlayer`, minus the online ids). */
  savedPlayers?: Iterable<Player>;
  /** Per bank (shop id), how many characters keep a balance there (`PlayerDatabase.bankHoldersByShop`). */
  bankShops?: ReadonlyMap<number, number>;
}

/** A `LiveUse` as plain data (`kind\tid` -> holders), so it can cross to the publish worker (content/publishJob.ts). */
export type LiveUseIndex = Map<string, string[]>;

export const liveUseFrom = (index: LiveUseIndex): LiveUse => ({ uses: (kind, id) => index.get(`${kind}\t${id}`) ?? [] });

export function worldLiveUse(sources: LiveUseSources): LiveUse {
  return liveUseFrom(worldLiveUseIndex(sources));
}

export function worldLiveUseIndex({ world, savedPlayers = [], bankShops }: LiveUseSources): LiveUseIndex {
  const online = world.allPlayers();
  const onlineIds = new Set(online.map((p) => p.id));
  return mergeLiveUse(
    playersUseIndex(online, true),
    playersUseIndex([...savedPlayers].filter((p) => !onlineIds.has(p.id)), false),
    worldPartsUseIndex(world),
    banksUseIndex(bankShops),
  );
}

/** Concatenates indexes: each key's holders in argument order (`worldLiveUseIndex`'s sections). */
export function mergeLiveUse(...parts: LiveUseIndex[]): LiveUseIndex {
  const index: LiveUseIndex = new Map();
  for (const part of parts) {
    for (const [k, list] of part) {
      const have = index.get(k);
      if (have) have.push(...list);
      else index.set(k, [...list]);
    }
  }
  return index;
}

function indexAdder(): { index: LiveUseIndex; add(kind: ContentKind, id: number | string, what: string): void } {
  const index: LiveUseIndex = new Map();
  return {
    index,
    add(kind, id, what) {
      const k = `${kind}\t${id}`;
      const list = index.get(k);
      if (list) list.push(what);
      else index.set(k, [what]);
    },
  };
}

const roomOf = (c: { map: number; x: number }) => roomId(c.map, c.x);

/** Players' holdings: `online` ones (in the world) or saved characters (offline). */
export function playersUseIndex(players: Iterable<Player>, online: boolean): LiveUseIndex {
  const { index, add } = indexAdder();
  for (const p of players) {
    const who = online ? `${p.name} (online)` : p.name;
    for (const id of new Set(playerItemIds(p))) add("items", id, `${who} holds it`);
    add("rooms", roomOf(p.room), online ? `${p.name} is there` : `${p.name} logged off there`);
    for (const id of new Set(p.spellbook)) if (id) add("spells", id, `${who} knows it`);
    for (const s of p.activeSpells) if (s) add("spells", s.spellId, `running on ${who}`);
    add("races", p.raceId, who);
    add("classes", p.classId, who);
  }
  return index;
}

/** Floors, hidden items, live monsters and gang shops. */
export function worldPartsUseIndex(world: LiveUseWorld): LiveUseIndex {
  const { index, add } = indexAdder();
  for (const room of world.allRooms()) {
    const here = roomOf(room.template.coords);
    let floor = 0;
    for (const it of [...room.groundItems, ...(room.hiddenItems ?? [])]) {
      add("items", it.templateId, `on the floor of room ${here}`);
      floor++;
    }
    if (floor) add("rooms", here, `${floor} item(s) on its floor`);
  }

  for (const m of world.allMonsters()) {
    const at = roomOf(m.room);
    add("monsters", m.templateId, `alive in room ${at}`);
    add("rooms", at, `monster ${m.templateId} is there`);
    for (const d of m.carriedDrops) add("items", d.templateId, `carried by monster ${m.templateId} in room ${at}`);
    for (const s of m.activeSpells) if (s) add("spells", s.spellId, `running on monster ${m.templateId}`);
  }

  for (const [shopId, slots] of world.gangShops.entries()) {
    for (const s of slots) if (s.itemId > 0 && s.quantity > 0) add("items", s.itemId, `stocked in gang shop ${shopId}`);
  }
  return index;
}

/** Bank balances per bank (`PlayerDatabase.bankHoldersByShop`). */
export function banksUseIndex(bankShops: ReadonlyMap<number, number> | undefined): LiveUseIndex {
  const { index, add } = indexAdder();
  for (const [shopId, n] of bankShops ?? []) if (n > 0) add("shops", shopId, `${n} bank balance(s) kept there`);
  return index;
}

/**
 * A publish's live use, as asked on the tick thread (SYS-platform-beta/editor-liveuse-saves-large-roster): the world half is
 * built there (online players, floors, monsters, gang shops: they change every step), the saved half is read by the publish
 * worker on its own read-only connection to players.db (`resolveLiveUse`), so a large roster never stalls a step. `skip`:
 * the players online at the ask; the drain checks each of them again by their state then (content/livePublish.ts).
 * Plain data: it crosses to the worker.
 */
export interface LiveUseAsk {
  online: LiveUseIndex;
  world: LiveUseIndex;
  saves: { playersDb: string; skip: number[]; reconcile: ReconcileView | null } | null;
}

/** The world half now, the saved half as a read for the worker. `db` absent (or in memory): no saved half. */
export function liveUseAsk(world: WorldState, gameData: GameData, db?: PlayerDatabase): LiveUseAsk {
  const online = world.allPlayers();
  const fileDb = db && db.path !== "" && db.path !== ":memory:" ? db : undefined;
  return {
    online: playersUseIndex(online, true),
    world: worldPartsUseIndex(world),
    saves: fileDb ? { playersDb: fileDb.path, skip: online.map((p) => p.id), reconcile: reconcileView(gameData) } : null,
  };
}

/**
 * The running server's publish ask (the LivePublisher `liveUse` option): the world half now, on the tick; the promise settles
 * once every save queued so far is on disk (`PlayerDatabase.savesOnDisk`), so the worker's read sees them. The tick never
 * waits and never reads the players table here.
 */
export function serverLiveUseAsk(world: WorldState, gameData: GameData, db: PlayerDatabase): Promise<LiveUseAsk> {
  const ask = liveUseAsk(world, gameData, db);
  return db.savesOnDisk().then(() => ask);
}

/**
 * The whole index an ask stands for, read where this runs (the publish worker). The caller settled the save barrier
 * (`PlayerDatabase.savesOnDisk`) before the ask crossed, so every save queued at the ask is on disk. One read transaction:
 * the players and the bank balances come from the same snapshot.
 */
export function resolveLiveUse(live: LiveUseIndex | LiveUseAsk): LiveUseIndex {
  if (live instanceof Map) return live;
  if (!live.saves) return mergeLiveUse(live.online, live.world);
  const db = new Database(live.saves.playersDb, { readonly: true, fileMustExist: true });
  try {
    db.pragma("busy_timeout = 5000");
    const skip = new Set(live.saves.skip);
    const data = reconcileDataFrom(live.saves.reconcile);
    const read = db.transaction(() => ({ rows: selectAllPlayerRows(db), banks: selectBankHoldersByShop(db) }));
    const { rows, banks } = read();
    const saved: Player[] = [];
    for (const r of rows) {
      if (skip.has(r.id)) continue;
      const p = rowToPlayer(r);
      reconcileSave(p, data);
      saved.push(p);
    }
    return mergeLiveUse(live.online, playersUseIndex(saved, false), live.world, banksUseIndex(banks));
  } finally {
    db.close();
  }
}

/**
 * The running server's `LiveUse`: the world plus every saved character and bank balance in the player database. A save that
 * missed a publish is read as its next login will hold it (player/contentReconcile.ts), so a record that replaced one of its
 * items, rooms or spells counts as in use and cannot be deleted without a replacement of its own.
 */
export function serverLiveUse(world: WorldState, gameData: GameData, db: PlayerDatabase): LiveUse {
  return liveUseFrom(serverLiveUseIndex(world, gameData, db));
}

export function serverLiveUseIndex(world: WorldState, gameData: GameData, db: PlayerDatabase): LiveUseIndex {
  const online = new Set(world.allPlayers().map((p) => p.id));
  const saved = db.loadAllRows().filter((r) => !online.has(r.id)).map((r) => {
    const p = rowToPlayer(r);
    reconcileSave(p, gameData);
    return p;
  });
  return worldLiveUseIndex({ world, gameData, savedPlayers: saved, bankShops: db.bankHoldersByShop() });
}

/**
 * What the saved state alone holds, with no world running (SYS-platform-beta/editor-import-replace-saves-check): every saved
 * character, bank balance, gang shop slot, saved room floor and saved live monster, as the next boot restores them. A
 * re-import checks it against the new world, as a publish checks its deletes. `oldGameData` (the world the saves ran on)
 * reads a save that missed a publish as its next login would hold it, for a store whose deletes the import would discard.
 */
export function savedStateUseIndex(db: PlayerDatabase, oldGameData?: GameData): LiveUseIndex {
  const savedPlayers = db.loadAllRows().map((r) => {
    const p = rowToPlayer(r);
    if (oldGameData) reconcileSave(p, oldGameData);
    return p;
  });
  const rooms = db.loadRoomStates().map((r) => ({
    template: { coords: { map: r.map, x: r.room } },
    groundItems: r.state.items,
    hiddenItems: r.state.hidden ?? [],
  }));
  const monsters = db.loadActiveMonsters().map((m) => m.monster);
  const shops = new Map(db.loadGangShops().map((g) => [g.shopId, g.slots] as [number, { itemId: number; quantity: number }[]]));
  const world: LiveUseWorld = { allPlayers: () => [], allRooms: () => rooms, allMonsters: () => monsters, gangShops: shops };
  return worldLiveUseIndex({ world, savedPlayers, bankShops: db.bankHoldersByShop() });
}
