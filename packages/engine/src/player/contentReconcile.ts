import { bookCap } from "../commands/bank.js";
import { isKey, RING_HIT } from "../commands/items.js";
import { contentDeletesFrom, resolveReplacement, type DeleteRow } from "../content/contentDeletes.js";
import { roomId, type ContentKind } from "@lazarus/game-model";
import { rowToPlayer, type PlayerDatabase } from "../data/database.js";
import type { ItemInstance, Player, SpellGift } from "../types/player.js";
import { roomKey, type GameData, type ItemTemplate, type SpellTemplate } from "../types/templates.js";
import { giftsOf, isStatAbility, slotGifts } from "../world/spellGave.js";
import { addGiftStats } from "../world/timedEffects.js";
import { u16 } from "../util/int16.js";

/*
 * A save that was offline while a publish deleted a record it holds gets the publish's replacement at its next login
 * (ADR-0033 rule 7, ADR-0034 rule 6; SYS-platform-beta/editor-p1-save-content-revision). Runs first in `rehydratePlayer`, so
 * vanilla's own `_LOAD_PLAYER` checks (light slot, race/class range, map rules, stat recompute) see the replaced record.
 *
 * Only ids the live world no longer has AND a published delete replaced are touched (content/contentDeletes.ts). Vanilla,
 * the JSON source and a fresh import have no such deletes, so for them this is a no-op and the load is unchanged. It is
 * idempotent: a second run finds nothing missing. Players see no message for it (ADR-0034 rule 7).
 *
 * Items: the copy becomes a new copy of the replacement (its template's `uses` as charges). A worn or wielded copy stays on
 * only when the replacement is worn in the same place (`wornOn`); otherwise it goes back to its own carry slot. A spell the
 * deleted item granted while worn (ability 160) leaves the spellbook. Max HP from worn gear (ability 88) needs nothing: the
 * load's stat recompute reads the worn templates. A replacement on the key ring that is no longer a key moves to the pack
 * when there is room.
 */

export interface ContentReconcileChange {
  kind: ContentKind;
  from: string;
  to: string;
  where: string;
}

/**
 * What `reconcileSave` reads of the game data. A `GameData` is one; `reconcileDataFrom` builds one in the publish worker from
 * a `ReconcileView` (SYS-platform-beta/editor-liveuse-saves-large-roster).
 */
export interface ReconcileData {
  content?: GameData["content"];
  items: Pick<GameData["items"], "has" | "get">;
  rooms: Pick<GameData["rooms"], "has">;
  spells: Pick<GameData["spells"], "has" | "get">;
  races: Pick<GameData["races"], "has">;
  classes: Pick<GameData["classes"], "has">;
}

const SAVE_RECONCILE_KINDS = ["items", "rooms", "spells", "races", "classes"] as const;
type SaveReconcileKind = (typeof SAVE_RECONCILE_KINDS)[number];

/**
 * `reconcileSave`'s input as plain data, so it can cross to a worker: the revision, the delete rows, whether the live world
 * has each id a delete row names (the deleted id and its replacement), and the item and spell templates among them that exist.
 * `reconcileSave` asks the game data only through `resolveReplacement`'s `exists` and, for an id that resolved, `items.get` / `spells.get`:
 * an id no delete row names resolves to itself whether it exists or not (no swap either way), so the view answers "exists"
 * for it and is exact. Built from the delete rows only, so its size follows the store's deletes, never the roster.
 */
export interface ReconcileView {
  revision: number;
  rows: readonly DeleteRow[];
  /** `kind\tid` -> whether the live world has it, for every id a delete row names. */
  exists: [string, boolean][];
  items: [number, ItemTemplate][];
  /** The spell templates among them that exist: a running spell's replacement changes the current stats. */
  spells: [number, SpellTemplate][];
}

export function reconcileView(gameData: GameData): ReconcileView | null {
  const content = gameData.content;
  if (!content) return null;
  const rows = content.deletes.rows ?? [];
  const exists = new Map<string, boolean>();
  const items = new Map<number, ItemTemplate>();
  const spells = new Map<number, SpellTemplate>();
  const has = (kind: SaveReconcileKind, id: string): boolean => {
    switch (kind) {
      case "items": return gameData.items.has(Number(id));
      case "rooms": {
        const m = /^(\d+)\/(\d+)$/.exec(id);
        return !!m && gameData.rooms.has(roomKey({ map: Number(m[1]), x: Number(m[2]), y: 0, z: 0 }));
      }
      case "spells": return gameData.spells.has(Number(id));
      case "races": return gameData.races.has(Number(id) as Player["raceId"]);
      case "classes": return gameData.classes.has(Number(id) as Player["classId"]);
    }
  };
  for (const r of rows) {
    if (!(SAVE_RECONCILE_KINDS as readonly string[]).includes(r.kind)) continue;
    const kind = r.kind as SaveReconcileKind;
    for (const id of [r.id, r.replacement]) {
      const key = `${kind}\t${id}`;
      if (exists.has(key)) continue;
      const live = has(kind, id);
      exists.set(key, live);
      const t = kind === "items" && live ? gameData.items.get(Number(id) as ItemInstance["templateId"]) : undefined;
      if (t) items.set(t.id, t);
      const s = kind === "spells" && live ? gameData.spells.get(Number(id)) : undefined;
      if (s) spells.set(Number(id), s);
    }
  }
  return { revision: content.revision, rows, exists: [...exists], items: [...items], spells: [...spells] };
}

/** The `ReconcileData` a `ReconcileView` stands for (see there); null view = no published content (nothing reconciles). */
export function reconcileDataFrom(view: ReconcileView | null): ReconcileData {
  const exists = new Map(view?.exists ?? []);
  const items = new Map(view?.items ?? []);
  const spells = new Map(view?.spells ?? []);
  const has = (kind: SaveReconcileKind) => (id: number | string) => exists.get(`${kind}\t${id}`) ?? true;
  const roomHas = (key: string) => {
    const m = /^(\d+):(\d+),/.exec(key); // roomKey: `map:x,y,z`
    return m ? (exists.get(`rooms\t${m[1]}/${m[2]}`) ?? true) : true;
  };
  return {
    ...(view ? { content: { revision: view.revision, deletes: contentDeletesFrom(view.rows) } } : {}),
    items: { has: has("items"), get: (id: number) => items.get(id) } as ReconcileData["items"],
    rooms: { has: roomHas } as ReconcileData["rooms"],
    spells: { has: has("spells"), get: (id: number) => spells.get(id) } as ReconcileData["spells"],
    races: { has: has("races") } as ReconcileData["races"],
    classes: { has: has("classes") } as ReconcileData["classes"],
  };
}

export function reconcileSave(player: Player, gameData: ReconcileData): ContentReconcileChange[] {
  const content = gameData.content;
  if (!content) return [];
  player.contentRevision = content.revision;
  const out: ContentReconcileChange[] = [];
  const swap = (kind: ContentKind, id: number, exists: (id: string) => boolean, where: string): number | null => {
    const to = resolveReplacement(content.deletes, kind, String(id), exists);
    if (to === undefined || to === String(id)) return null;
    out.push({ kind, from: String(id), to, where });
    return Number(to);
  };

  // ---- items ----
  const itemExists = (s: string) => gameData.items.has(Number(s));
  const replaceItem = (it: ItemInstance, where: string): { to: number; wornOnBefore: number | undefined; granted: number[] } | null => {
    const from = it.templateId;
    const to = swap("items", from, itemExists, where);
    if (to === null) return null;
    const before = content.deletes.deleted("items", String(from))?.before;
    const abilities = (before?.abilities as { id: number; value: number }[] | undefined) ?? [];
    it.templateId = to as ItemInstance["templateId"];
    it.charges = gameData.items.get(to as ItemInstance["templateId"])?.uses ?? 0;
    return {
      to,
      wornOnBefore: typeof before?.wornOn === "number" ? before.wornOn : undefined,
      granted: abilities.filter((a) => a.id === 160).map((a) => u16(a.value)),
    };
  };
  const dropGranted = (spells: number[]) => {
    for (const s of spells) for (let k = 0; k < player.spellbook.length; k++) if (player.spellbook[k] === s) player.spellbook[k] = null;
  };
  /** A worn copy whose replacement is worn elsewhere comes off into its own carry slot (or the first free one). */
  const takeOff = (it: ItemInstance): boolean => {
    const own = it.slot;
    if (own === RING_HIT) return true; // its ring copy never left the ring
    const free = own !== undefined && own < player.inventory.length && player.inventory[own] === null ? own : player.inventory.indexOf(null);
    if (free === -1) return false;
    delete it.slot;
    player.inventory[free] = it;
    return true;
  };

  /** A worn or wielded copy: replaced in place when worn in the same place, else taken off. True = it came off. */
  const replaceWorn = (it: ItemInstance, where: string): boolean => {
    const r = replaceItem(it, where);
    if (!r) return false;
    const rt = gameData.items.get(r.to as ItemInstance["templateId"]);
    dropGranted(r.granted);
    if (rt?.wornOn !== r.wornOnBefore) return takeOff(it);
    for (const a of rt?.abilities ?? []) if (a.id === 160 && !player.spellbook.includes(u16(a.value))) {
      const free = player.spellbook.indexOf(null);
      if (free !== -1) player.spellbook[free] = u16(a.value); // wear_armour's grant, as commands/items.ts equipItemAbilities
    }
    return false;
  };

  for (const it of player.inventory) if (it) replaceItem(it, "carried");
  if (player.weapon && replaceWorn(player.weapon, "wielded")) player.weapon = null;
  for (let i = 0; i < player.equipment.length; i++) {
    const it = player.equipment[i];
    if (it && replaceWorn(it, "worn")) player.equipment[i] = null;
  }
  const ring = player.keyRing ?? [];
  for (let i = 0; i < ring.length; i++) {
    const it = ring[i];
    if (!it || !replaceItem(it, "key ring")) continue;
    const rt = gameData.items.get(it.templateId);
    const free = player.inventory.indexOf(null);
    if (rt && !isKey(rt) && free !== -1) {
      player.inventory[free] = it;
      ring[i] = null;
    }
  }

  // ---- rooms ----
  const roomExists = (s: string) => {
    const m = /^(\d+)\/(\d+)$/.exec(s);
    return !!m && gameData.rooms.has(roomKey({ map: Number(m[1]), x: Number(m[2]), y: 0, z: 0 }));
  };
  const swapRoom = (c: Player["room"], where: string): Player["room"] | null => {
    const from = roomId(c.map, c.x);
    const to = resolveReplacement(content.deletes, "rooms", from, roomExists);
    if (to === undefined || to === from) return null;
    out.push({ kind: "rooms", from, to, where });
    const [map, x] = to.split("/").map(Number);
    return { map, x, y: 0, z: 0 };
  };
  const room = swapRoom(player.room, "logged off there");
  if (room) player.room = room;
  if (player.roomHistory) player.roomHistory = player.roomHistory.map((c) => swapRoom(c, "room history") ?? c);

  // ---- spells ----
  const spellExists = (s: string) => gameData.spells.has(Number(s));
  for (let k = 0; k < player.spellbook.length; k++) {
    const id = player.spellbook[k];
    if (!id) continue;
    const to = swap("spells", id, spellExists, "spellbook");
    if (to === null) continue;
    const known = player.spellbook.includes(to);
    player.spellbook[k] = known ? null : to;
    // A running spell that put it in the book (ability 160) now owes the replacement, or nothing when that was already known.
    for (const s of player.activeSpells) {
      if (s?.gave) s.gave = s.gave.flatMap(([a, v]): SpellGift[] => (a !== 160 || (v || s.power) !== id ? [[a, v]] : known ? [] : [[a, to]]));
    }
  }
  for (const s of player.activeSpells) {
    if (!s) continue;
    const to = swap("spells", s.spellId, spellExists, "running");
    if (to === null) continue;
    // The current stats swap with the spell: what the slot gave comes off (an older save: the deleted record's), the replacement's
    // goes on. Poison, HP and a spell in the book are not given again, so the slot goes on owing what the deleted spell gave.
    const was = content.deletes.deleted("spells", String(s.spellId))?.before?.abilities as SpellTemplate["abilities"] | undefined;
    const old = slotGifts(s, was ? { abilities: was } : undefined);
    const now = giftsOf({ abilities: gameData.spells.get(to)?.abilities ?? [] }).filter(([a]) => isStatAbility(a));
    addGiftStats(player, old, -1);
    addGiftStats(player, slotGifts({ power: s.power, gave: now }, undefined), 1);
    s.gave = [...old.filter(([a]) => !isStatAbility(a)), ...now];
    s.spellId = to as typeof s.spellId;
  }

  // ---- race, class ----
  const race = swap("races", player.raceId, (s) => gameData.races.has(Number(s) as Player["raceId"]), "race");
  if (race !== null) player.raceId = race as Player["raceId"];
  const cls = swap("classes", player.classId, (s) => gameData.classes.has(Number(s) as Player["classId"]), "class");
  if (cls !== null) player.classId = cls as Player["classId"];
  return out;
}

/**
 * Bank balances kept at a deleted bank move to its replacement, added to any balance already kept there (both the
 * character books and the books held for a slot's next character). Bank books are not part of a character's save, so
 * this runs over the whole database: at boot, and after a publish is applied (SYS-platform-beta/editor-p1-live-reload).
 * A merged book is clamped to what a book can hold (`bookCap`; SYS-platform-beta/editor-bank-merge-cap); `capped` counts them.
 * Idempotent; returns the banks it moved.
 */
export function reconcileBankShops(db: PlayerDatabase, gameData: GameData): { from: number; to: number; capped: number }[] {
  const content = gameData.content;
  if (!content) return [];
  const moved: { from: number; to: number; capped: number }[] = [];
  for (const shop of db.bankShopIds()) {
    const to = resolveReplacement(content.deletes, "shops", String(shop), (s) => gameData.shops.has(Number(s)));
    if (to === undefined || to === String(shop)) continue;
    const capped = db.moveBankShop(shop, Number(to), bookCap());
    moved.push({ from: shop, to: Number(to), capped });
  }
  return moved;
}

/**
 * The saves of characters who are not online, reconciled in the database (SYS-platform-beta/editor-offline-save-readers).
 * Offline readers (the nightly cleanup, the gang-house table, the console's character views, the top list's SQL) then see
 * what the next login would load, not ids a publish deleted. Runs at boot and after a live apply that deleted a record a save
 * can hold. Only a save `reconcileSave` changed is written, and only its reconciled fields (`saveContentReconcileFields`).
 * Idempotent; a no-op without published deletes (vanilla, the JSON source, a fresh import). `skip`: ids whose live object
 * is authoritative (online players; their own save carries it). Returns every offline save, reconciled, and the changes.
 */
export function reconcileOfflineSaves(
  db: PlayerDatabase,
  gameData: GameData,
  skip: ReadonlySet<number> = new Set(),
): { players: Player[]; changed: { player: string; changes: ContentReconcileChange[] }[] } {
  const players: Player[] = [];
  const changed: { player: string; changes: ContentReconcileChange[] }[] = [];
  for (const row of db.loadAllRows()) {
    if (skip.has(row.id)) continue;
    const p = rowToPlayer(row);
    const changes = reconcileSave(p, gameData);
    players.push(p);
    if (!changes.length) continue;
    db.saveContentReconcileFields(p);
    changed.push({ player: p.name, changes });
  }
  return { players, changed };
}
