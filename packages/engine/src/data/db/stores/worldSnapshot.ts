/**
 * World persistence: kill stamps, shop stock (and the legacy slot-keyed rows), gangs and gang shops, item counts, active monsters, room records and the world snapshot,
 * on PlayerDatabase's connection. Moved verbatim from data/database.ts (SYS-platform-beta/engine-database-ts-split);
 * PlayerDatabase keeps the same methods and hands them here.
 */
import type Database from "better-sqlite3";
import type { PlayerDatabase } from "../../database.js";
import type { MonsterInstance } from "../../../types/world.js";
import type { SavedMonster } from "../../../world/activeMonsters.js";
import type { PersistedGangShop } from "../../../world/gangShops.js";
import type { LegacyShopStock, PersistedShopStock } from "../../../world/shopStock.js";
import type { GangRecord, GangSink } from "../../../world/gangs.js";
import { ROOM_SNAPSHOT_VERSION, type RoomRecordState, type SavedRoom } from "../../../world/roomState.js";
import { WORLD_SNAPSHOT_REVISION_KEY, type WrittenMonster } from "../rows.js";
import { immediateTx } from "../tx.js";

export class WorldSnapshotStore {
  private readonly stmtLoadKilledTemplates: Database.Statement;
  private readonly stmtMarkTemplateKilled: Database.Statement;
  private readonly stmtLoadShopStock: Database.Statement;
  private readonly stmtSaveShopStock: Database.Statement;
  private readonly stmtLoadLegacyShopStock: Database.Statement;

  constructor(private readonly db: Database.Database, private readonly host: PlayerDatabase) {
    this.stmtLoadKilledTemplates = this.db.prepare(
      "SELECT template_id, killed_at_minutes FROM monster_templates WHERE killed = 1",
    );
    this.stmtMarkTemplateKilled = this.db.prepare(
      `INSERT INTO monster_templates (template_id, killed, killed_at_minutes)
       VALUES (@template_id, 1, @killed_at_minutes)
       ON CONFLICT (template_id)
       DO UPDATE SET killed = 1, killed_at_minutes = @killed_at_minutes`,
    );
    this.stmtLoadShopStock = this.db.prepare(
      "SELECT shop_id, item_id, copy, quantity FROM shop_stock_lines",
    );
    this.stmtSaveShopStock = this.db.prepare(
      `INSERT INTO shop_stock_lines (shop_id, item_id, copy, quantity) VALUES (@shop_id, @item_id, @copy, @quantity)
       ON CONFLICT (shop_id, item_id, copy) DO UPDATE SET quantity = @quantity`,
    );
    this.stmtLoadLegacyShopStock = this.db.prepare(
      "SELECT shop_id, slot, quantity FROM shop_stock",
    );
  }

  /** One IMMEDIATE transaction on PlayerDatabase's connection (data/db/tx.ts). */
  private tx<A extends unknown[], R>(fn: (...args: A) => R): (...args: A) => R {
    return immediateTx(this.db, fn);
  }

  /**
   * F-085/F-088 — WHEN each monster template was last killed in this world (the DLL's
   * `DateKilled`/`TimeKilled`), as `[templateId, minutesSinceEpoch]`. Hydrated into
   * `WorldState` at boot, BEFORE any monster is spawned, because it decides both
   * whether a population-limited template's spawn rolls its drop slots (F-085) and
   * whether a unique is still inside its respawn cooldown (F-088).
   *
   * A row from the pre-F-088 flag-only schema has no stamp; it yields 0, which reads
   * as "killed, WHEN unknown" — see `WorldState.killStamps`.
   */
  loadKillStamps(): [number, number][] {
    const rows = this.stmtLoadKilledTemplates.all() as {
      template_id: number;
      killed_at_minutes: number | null;
    }[];
    return rows.map((r) => [r.template_id, r.killed_at_minutes ?? 0]);
  }

  markKilled(templateId: number, killMinute: number): void {
    this.stmtMarkTemplateKilled.run({ template_id: templateId, killed_at_minutes: killMinute });
  }

  /**
   * F-086 — live shop stock. Hydrated into the shop data at boot BEFORE
   * `initShopStock`, because vanilla's boot restock pass operates on the persisted
   * ShopNow: it tops up what was left, not what the DAT says.
   */
  loadShopStock(): PersistedShopStock[] {
    const rows = this.stmtLoadShopStock.all() as { shop_id: number; item_id: number; copy: number; quantity: number }[];
    return rows.map((r) => ({ shopId: r.shop_id, itemId: r.item_id, copy: r.copy, quantity: r.quantity }));
  }

  /** Slot-keyed rows saved before the re-key (ADR-0033 rule 8), waiting for `ShopStock.attach` to convert them. */
  loadLegacyShopStock(): LegacyShopStock[] {
    const rows = this.stmtLoadLegacyShopStock.all() as { shop_id: number; slot: number; quantity: number }[];
    return rows.map((r) => ({ shopId: r.shop_id, slot: r.slot, quantity: r.quantity }));
  }

  /** Called once the legacy rows are converted and re-saved. */
  clearLegacyShopStock(): void {
    this.db.exec("DELETE FROM shop_stock");
  }

  /** SYS-gangs/store-and-flags: every WCCGANGS record (world/gangs.ts `GangStore.attach`). */
  loadGangs(): GangRecord[] {
    const rows = this.db.prepare("SELECT * FROM gangs ORDER BY exp_seq, rowid").all() as (Omit<GangRecord, "key"> & { gang_key: string; exp_seq?: number })[];
    return rows.map(({ gang_key, exp_seq: _seq, ...r }) => ({ key: gang_key, ...r }));
  }

  /** The store's write-through sink (update-else-insert, as save_gang_from_buffer). */
  gangSink(): GangSink {
    const upsert = this.db.prepare(`INSERT INTO gangs (gang_key, name, exp, leader, created, members, flags, overexp, overflows)
      VALUES (@key, @name, @exp, @leader, @created, @members, @flags, @overexp, @overflows)
      ON CONFLICT(gang_key) DO UPDATE SET name = @name, exp = @exp, leader = @leader, created = @created, members = @members,
        flags = @flags, overexp = @overexp, overflows = @overflows`);
    const del = this.db.prepare("DELETE FROM gangs WHERE gang_key = ?");
    return { saveGang: (rec) => void upsert.run(rec), deleteGang: (key) => void del.run(key) };
  }

  /** SYS-gangs/controller-key-stock: every gang shop's live record (world/gangShops.ts `GangShops.attach`). */
  loadGangShops(): PersistedGangShop[] {
    const shops = this.db.prepare("SELECT shop_id, markup, owner_user AS owner_id FROM gang_shops").all() as { shop_id: number; markup: number; owner_id: number | null }[];
    const slots = this.db.prepare("SELECT shop_id, slot, item_id, quantity, price, currency FROM gang_shop_slots ORDER BY shop_id, slot").all() as {
      shop_id: number; slot: number; item_id: number; quantity: number; price: number; currency: number;
    }[];
    return shops.map((s) => ({
      shopId: s.shop_id, markup: s.markup, owner: s.owner_id,
      slots: slots.filter((r) => r.shop_id === s.shop_id).map((r) => ({ slot: r.slot, itemId: r.item_id, quantity: r.quantity, price: r.price, currency: r.currency })),
    }));
  }

  /** Write-through of one gang shop's record (the DLL marks the shop dirty and the cache writes it back: host pacing). */
  saveGangShop(shop: PersistedGangShop): void {
    this.tx(() => {
      this.db.prepare(`INSERT INTO gang_shops (shop_id, markup, owner_user) VALUES (@shop_id, @markup, @owner)
        ON CONFLICT(shop_id) DO UPDATE SET markup = @markup, owner_user = @owner`).run({ shop_id: shop.shopId, markup: shop.markup, owner: shop.owner });
      const up = this.db.prepare(`INSERT INTO gang_shop_slots (shop_id, slot, item_id, quantity, price, currency)
        VALUES (@shop_id, @slot, @item_id, @quantity, @price, @currency)
        ON CONFLICT(shop_id, slot) DO UPDATE SET item_id = @item_id, quantity = @quantity, price = @price, currency = @currency`);
      for (const s of shop.slots) up.run({ shop_id: shop.shopId, slot: s.slot, item_id: s.itemId, quantity: s.quantity, price: s.price, currency: s.currency });
    })();
  }

  saveShopStock(row: PersistedShopStock): void {
    this.stmtSaveShopStock.run({ shop_id: row.shopId, item_id: row.itemId, copy: row.copy, quantity: row.quantity });
  }

  /** SYS-inventory/limited-items-shops — see `world/itemLimits.ts` (`ItemCountStore`). */
  hasItemCountSnapshot(): boolean {
    return this.db.prepare("SELECT 1 FROM item_counts WHERE item_id = 0").get() !== undefined;
  }

  loadItemCounts(): [number, number][] {
    const rows = this.db.prepare("SELECT item_id, count FROM item_counts WHERE item_id <> 0").all() as { item_id: number; count: number }[];
    return rows.map((r) => [r.item_id, r.count]);
  }

  saveItemCounts(entries: [number, number][]): void {
    const insert = this.db.prepare("INSERT INTO item_counts (item_id, count) VALUES (?, ?)");
    this.tx(() => {
      this.db.exec("DELETE FROM item_counts");
      insert.run(0, 0);
      for (const [id, n] of entries) insert.run(id, n);
    })();
  }

  /** SYS-spawn/active-monster-persistence — see `world/activeMonsters.ts` (`ActiveMonsterStore`). */
  hasActiveMonsterSnapshot(): boolean {
    return this.db.prepare("SELECT 1 FROM active_monsters WHERE instance_id = 0").get() !== undefined;
  }

  /** Drop the active-monster snapshot, so the next restore finds none (the operator's monster reset). */
  clearActiveMonsters(): void {
    this.writtenMonsters = null;
    this.db.exec("DELETE FROM active_monsters");
  }

  loadActiveMonsters(): SavedMonster[] {
    const rows = this.db.prepare("SELECT slot, data FROM active_monsters WHERE instance_id <> 0 ORDER BY instance_id").all() as { slot: number; data: string }[];
    return rows.map((r) => ({ monster: JSON.parse(r.data) as MonsterInstance, slot: r.slot }));
  }

  /** SYS-inventory/nightly-sweep — see `world/roomState.ts`. */
  hasRoomSnapshot(): boolean {
    return this.db.prepare("SELECT 1 FROM room_state WHERE map = 0 AND room = 0").get() !== undefined;
  }

  roomSnapshotVersion(): string {
    const row = this.db.prepare("SELECT data FROM room_state WHERE map = 0 AND room = 0").get() as { data: string } | undefined;
    return row?.data ?? "";
  }

  loadRoomStates(): SavedRoom[] {
    const rows = this.db.prepare("SELECT map, room, data FROM room_state WHERE NOT (map = 0 AND room = 0) ORDER BY map, room").all() as { map: number; room: number; data: string }[];
    return rows.map((r) => ({ map: r.map, room: r.room, state: JSON.parse(r.data) as RoomRecordState }));
  }

  /**
   * The item counts, the active monsters and (when given) the room records in one transaction (`ItemCountStore.saveWorldSnapshot`).
   * SYS-platform-beta/world-snapshot-tick-hitch: the monster and room tables are written as a diff against what this process
   * last wrote (upsert a changed row, delete a gone one), so a quiet world costs a few rows, not a 5 MB rewrite. The tables
   * after the transaction are the same as a full rewrite would leave them (`saveWorldSnapshot.property.test.ts`). The first
   * write of a table in a process and the other writer of a table (`clearActiveMonsters`) fall back to the full rewrite; a
   * failed transaction rolls back to the rows the caches still describe. The counts (about a hundred rows) are rewritten whole.
   */
  saveWorldSnapshot(entries: [number, number][], monsters: SavedMonster[], rooms?: SavedRoom[], contentRevision?: number | null): void {
    const insertCount = this.db.prepare("INSERT INTO item_counts (item_id, count) VALUES (?, ?)");
    const monsterText = new Map<number, WrittenMonster>();
    for (const { monster, slot } of monsters) monsterText.set(monster.instanceId, { slot, data: JSON.stringify(monster) });
    let roomText: Map<string, string> | undefined;
    if (rooms) {
      roomText = new Map();
      for (const r of rooms) roomText.set(`${r.map},${r.room}`, JSON.stringify(r.state));
    }
    // the caches change only after the commit: a throw rolls the tables back to what they already describe
    this.tx(() => {
      if (roomText) this.writeRoomRows(roomText, this.writtenRooms);
      this.db.exec("DELETE FROM item_counts");
      insertCount.run(0, 0);
      for (const [id, n] of entries) insertCount.run(id, n);
      this.writeMonsterRows(monsterText, this.writtenMonsters);
      if (contentRevision !== undefined && contentRevision !== this.writtenSnapshotRevision) {
        this.host.settings.setServerSetting(WORLD_SNAPSHOT_REVISION_KEY, contentRevision === null ? null : String(contentRevision));
      }
    })();
    if (contentRevision !== undefined) this.writtenSnapshotRevision = contentRevision;
    this.writtenMonsters = monsterText;
    if (roomText) this.writtenRooms = roomText;
  }

  /** The content revision this process last wrote with the world snapshot (undefined = not yet written). */
  private writtenSnapshotRevision: number | null | undefined = undefined;

  /**
   * SYS-platform-beta/editor-older-save-deleted-records: the content revision the world snapshot was written on (null = written
   * by a world with no content store, or before the revision was kept). A boot compares it with a delete's revision.
   */
  worldSnapshotContentRevision(): number | null {
    const row = this.db.prepare("SELECT value FROM server_settings WHERE key = ?").get(WORLD_SNAPSHOT_REVISION_KEY) as { value: string } | undefined;
    return row ? Number(row.value) : null;
  }

  /** Last row written per `active_monsters` instance id, or null = the next write is a full rewrite. */
  private writtenMonsters: Map<number, WrittenMonster> | null = null;

  /** Last text written per `room_state` row (key `map,room`), or null = the next write is a full rewrite. */
  private writtenRooms: Map<string, string> | null = null;

  private writeMonsterRows(next: Map<number, WrittenMonster>, prev: Map<number, WrittenMonster> | null): void {
    const put = this.db.prepare("INSERT OR REPLACE INTO active_monsters (instance_id, slot, data) VALUES (?, ?, ?)");
    if (!prev) {
      this.db.exec("DELETE FROM active_monsters");
      put.run(0, -1, "");
      for (const [id, m] of next) put.run(id, m.slot, m.data);
      return;
    }
    const del = this.db.prepare("DELETE FROM active_monsters WHERE instance_id = ?");
    for (const id of prev.keys()) if (!next.has(id)) del.run(id);
    for (const [id, m] of next) {
      const was = prev.get(id);
      if (!was || was.slot !== m.slot || was.data !== m.data) put.run(id, m.slot, m.data);
    }
  }

  private writeRoomRows(next: Map<string, string>, prev: Map<string, string> | null): void {
    const put = this.db.prepare("INSERT OR REPLACE INTO room_state (map, room, data) VALUES (?, ?, ?)");
    const row = (key: string, text: string): void => {
      const [map, room] = key.split(",").map(Number);
      put.run(map, room, text);
    };
    if (!prev) {
      this.db.exec("DELETE FROM room_state");
      put.run(0, 0, ROOM_SNAPSHOT_VERSION);
      for (const [key, text] of next) row(key, text);
      return;
    }
    const del = this.db.prepare("DELETE FROM room_state WHERE map = ? AND room = ?");
    for (const key of prev.keys()) if (!next.has(key)) { const [map, room] = key.split(",").map(Number); del.run(map, room); }
    for (const [key, text] of next) if (prev.get(key) !== text) row(key, text);
  }
}
