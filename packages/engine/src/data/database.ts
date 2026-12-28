import { VisitedRooms } from "../player/visitedRooms.js";
import { chatPrefsBits } from "../player/chatPrefs.js";
import type { PermanentSettings } from "../world/retainedExp.js";
import { MIGRATIONS, SCHEMA, SCHEMA_VERSION } from "./db/schema.js";
import Database from "better-sqlite3";
import { type Player } from "../types/player.js";
import { defaultClock, type Clock } from "../util/rng.js";
import { log } from "@lazarus/protocol/log";
import { canonicalEmail } from "../platform/emailCanonical.js";
import type { SavedMonster } from "../world/activeMonsters.js";
import type { PersistedGangShop } from "../world/gangShops.js";
import type { LegacyShopStock, PersistedShopStock } from "../world/shopStock.js";
import { type GangRecord, type GangSink } from "../world/gangs.js";
import { type SavedRoom } from "../world/roomState.js";
import { PRODUCTION_SCRYPT, hashPasswordSync, isHashed, type ScryptParams } from "../platform/passwords.js";

import { AdminCommandStore } from "./db/stores/adminCommands.js";
import { LiveEventStore } from "./db/stores/liveEvents.js";
import { BugReportStore } from "./db/stores/bugReports.js";
import { PlayerRequestStore } from "./db/stores/playerRequests.js";
import { OutboxStore } from "./db/stores/outbox.js";
import { immediateTx } from "./db/tx.js";
import { NoticeStore } from "./db/stores/notices.js";
import { BanStore } from "./db/stores/bans.js";
import { ChatRuleStore } from "./db/stores/chatRules.js";
import { BotStore } from "./db/stores/bots.js";
import { SettingsStore } from "./db/stores/settings.js";
import { SessionStore } from "./db/stores/sessions.js";
import { EmailCodeStore } from "./db/stores/emailCodes.js";
import { SaveQueue } from "./db/saveQueue.js";
import { BankStore } from "./db/stores/banks.js";
import { WorldSnapshotStore } from "./db/stores/worldSnapshot.js";
import { AccountStore } from "./db/stores/accounts.js";
import { WorkerSaveWriter, type SaveWriterKind } from "./saveWriter.js";
import { applyConnectionPragmas } from "./saveWrite.js";

import { GIVEN_NAME_EXPR, SERVER_PARTS_SQL, OFFLINE_RUN_PART, OFFLINE_REPORT_PART, type PlayerRow, type AccountRow, type AccountListRow, type PendingDeletion, type LeaderboardRow, type CharSlotRow } from "./db/rows.js";
export { ADMIN_CANCELLED, isAdminLookup, ERASE_MAX_TRIES, WORLD_SNAPSHOT_REVISION_KEY, LOGIN_HISTORY_DAYS, EXPORT_ABOUT, CONSOLE_LOGIN_ROWS, OFFLINE_RUN_PART, OFFLINE_REPORT_PART } from "./db/rows.js";
export type { PlayerRow, AccountRow, BotAttackedResponse, BotRecord, ActiveBotRow, RetiredBotRow, EmailTokenRow, EmailCodeRow, TokenDevice, SessionTokenRow, DeviceLoginRow, PlayerRequestRow, AccountListRow, OutboxRow, NoticeJobRow, NoticeSendRow, PendingDeletion, AdminCommandRow, LeaderboardRow, BanFacts, CharSlotRow, InviteRow, BugReportRow } from "./db/rows.js";
import { prefColumns, statColumns, currentStatColumns, CURRENT_STATS_UPDATE, rowToPlayer, serializeItems, gangBits, serializeActiveSpells, serializeGrants, RECONCILE_FIELDS_UPDATE, reconcileFieldValues, selectAllPlayerRows } from "./db/playerRows.js";
export { slotWorn, gangBits, rowToPlayer, RECONCILE_FIELD_COLUMNS, RECONCILE_FIELDS_UPDATE, reconcileFieldValues, selectAllPlayerRows, selectBankHoldersByShop } from "./db/playerRows.js";
export type { ReconcileFieldColumn } from "./db/playerRows.js";
export { MIGRATIONS, SCHEMA_VERSION } from "./db/schema.js";

export class PlayerDatabase {
  private db: Database.Database;
  private stmtInsert!: Database.Statement;
  private stmtDelete!: Database.Statement;
  private stmtLoadByName!: Database.Statement;
  private stmtLoadById!: Database.Statement;
  private stmtTopByXp!: Database.Statement;
  private stmtLoadByAccountId!: Database.Statement;
  /** The file this database opened (`:memory:` / "" for an in-memory one). */
  readonly path: string;
  // Injectable clock (Faithfulness D7) — defaults to wall clock.
  private clock: Clock;
  /** Email links and codes (`email_tokens`, `email_codes`). */
  readonly emailCodes: EmailCodeStore;
  /** Sign-in sessions and kept-device logins (`session_tokens`, `device_logins`, `session_revocations`). */
  readonly sessions: SessionStore;
  /** Server settings, brand assets and player web-push subscriptions (`server_settings`, `brand_assets`, `player_push`). */
  readonly settings: SettingsStore;
  /** Bot accounts (`bot_accounts`, accounts.is_bot). */
  readonly bots: BotStore;
  /** Invites, account and address bans, and the sign-in history (`invites`, `ip_bans`, `login_history`, accounts' ban columns). */
  readonly bans: BanStore;
  readonly chatRules: ChatRuleStore;
  /** Sysop notice mailings and their per-account sends (`notice_jobs`, `notice_sends`). */
  readonly notices: NoticeStore;
  /** The mail outbox (`mail_outbox`). */
  readonly outbox: OutboxStore;
  /** Player requests to the sysop (`player_requests`). */
  readonly requests: PlayerRequestStore;
  /** Bug reports (`bug_reports`). */
  readonly bugs: BugReportStore;
  /** Live events and their presets (`live_events`, `event_presets`). */
  readonly events: LiveEventStore;
  /** The console's command queue and sysop action log (`admin_commands`). */
  readonly adminCommands: AdminCommandStore;
  /** The save queue and its writer (db/saveQueue.ts); the save and read-barrier methods hand off here. */
  private readonly saves: SaveQueue;
  /** Bankbooks (`bank_accounts`, `user_bankbooks`); PlayerDatabase's bank methods hand off here. */
  private readonly bankStore: BankStore;
  /** World persistence (kill stamps, shop stock, gangs, item counts, monsters, rooms); its methods hand off here. */
  private readonly worldStore: WorldSnapshotStore;
  /** Accounts; PlayerDatabase's account methods hand off here. */
  private readonly accountStore: AccountStore;

  /**
   * `saveWriter: "worker"` (src/index.ts's live DB only) writes saves on a background worker; anything else, a `:memory:` DB
   * included, writes them inline as they are asked for (SYS-platform-beta/save-writer-background).
   */
  constructor(path: string, clock: Clock = defaultClock, opts: {
    hashParams?: ScryptParams;
    saveWriter?: SaveWriterKind;
    /** Tests only: the worker writer's crash-injection hook and barrier bound. */
    saveWriterTest?: { testHooks?: boolean; flushTimeoutMs?: number };
  } = {}) {
    this.clock = clock;
    this.path = path;
    this.db = new Database(path);
    applyConnectionPragmas(this.db);
    this.emailCodes = new EmailCodeStore(this.db);
    this.sessions = new SessionStore(this.db, this.clock);
    this.settings = new SettingsStore(this.db, this.clock);
    this.bots = new BotStore(this.db, this.clock, this);
    this.bans = new BanStore(this.db, this.clock);
    this.chatRules = new ChatRuleStore(this.db, this.clock);
    this.notices = new NoticeStore(this.db);
    this.outbox = new OutboxStore(this.db);
    this.requests = new PlayerRequestStore(this.db, this.clock);
    this.bugs = new BugReportStore(this.db, this.clock);
    this.events = new LiveEventStore(this.db, this.clock);
    this.adminCommands = new AdminCommandStore(this.db, this.clock);
    // Rollback guard (SYS-platform-beta/save-compat): older code must not open, and then half-understand, a newer DB.
    const found = this.db.pragma("user_version", { simple: true }) as number;
    if (found > SCHEMA_VERSION) {
      this.db.close();
      log("error", "db_schema_too_new", { path, found, supported: SCHEMA_VERSION });
      throw new Error(
        `${path} is schema version ${found}, newer than this build understands (${SCHEMA_VERSION}); refusing to open it. Restore a backup or run a newer build.`,
      );
    }
    this.db.function("canon_email", { deterministic: true }, (e) => (typeof e === "string" ? canonicalEmail(e) : null));
    this.db.exec(SCHEMA);
    this.runMigrations();
    this.hashPlaintextPasswords(opts.hashParams ?? PRODUCTION_SCRYPT);
    this.prepareStatements();
    this.saves = new SaveQueue(this.db, this.clock, path, opts);
    this.bankStore = new BankStore(this.db, this);
    this.worldStore = new WorldSnapshotStore(this.db, this);
    this.accountStore = new AccountStore(this.db, this.clock, this);
  }

  /**
   * SYS-platform-beta/password-hashing: rows written before hashing hold plaintext. Hash them in place once (an empty
   * suicide password means "none set" and stays empty). Idempotent: hashed rows are skipped. A bot account's empty password
   * stays empty, so no password ever matches it (ADR-0031 d5).
   */
  private hashPlaintextPasswords(params: ScryptParams): void {
    const accounts = this.db.prepare("SELECT id, password FROM accounts WHERE is_bot = 0").all() as
      { id: number; password: string }[];
    const players = this.db
      .prepare("SELECT id, suicide_password FROM players WHERE suicide_password <> ''")
      .all() as { id: number; suicide_password: string }[];
    const setAccount = this.db.prepare("UPDATE accounts SET password = ? WHERE id = ?");
    const setSuicide = this.db.prepare("UPDATE players SET suicide_password = ? WHERE id = ?");
    let n = 0;
    this.tx(() => {
      for (const a of accounts) if (!isHashed(a.password)) { setAccount.run(hashPasswordSync(a.password, params), a.id); n++; }
      for (const p of players) if (!isHashed(p.suicide_password)) { setSuicide.run(hashPasswordSync(p.suicide_password, params), p.id); n++; }
    })();
    if (n > 0) console.log(`[db] hashed ${n} plaintext password(s)`);
  }

  /**
   * True when the given-name uniqueness index (below) could be created. False only on a legacy DB
   * that already holds two rows sharing a given name (the old rule was UNIQUE on the FULL name).
   */
  givenNameIndexUnique = true;

  private runMigrations(): void {
    const from = this.db.pragma("user_version", { simple: true }) as number;
    for (let v = from; v < MIGRATIONS.length; v++) {
      // One transaction per entry: the DDL and the version bump land together or not at all.
      this.tx(() => {
        try {
          this.db.exec(MIGRATIONS[v]);
        } catch (err) {
          // A DB that predates versioning (or a fresh one, whose base SCHEMA already has the early columns) holds
          // some columns already. Anything else is a real failure and must stop the boot.
          if (!(err instanceof Error && /duplicate column name/i.test(err.message))) throw err;
        }
        this.db.pragma(`user_version = ${v + 1}`);
      })();
    }
    if (from !== SCHEMA_VERSION) log("info", "db_migrated", { from, to: SCHEMA_VERSION });
    // Vanilla uniqueness is on the GIVEN (first) name, case-insensitive (SAMEAS; oracle capture
    // 2026-10-04). The legacy `name UNIQUE COLLATE NOCASE` (full name) stays — SQLite cannot drop it
    // without a table rebuild, and it is implied by the given-name rule. A unique expression index
    // adds the DB-level guarantee. Legacy DBs that already contain same-given-name rows cannot take a
    // UNIQUE index: those rows are left untouched (never deleted), a plain lookup index is created
    // instead, and the app-level check in `givenNameTaken` still refuses any NEW duplicate.
    try {
      this.db.exec(
        `CREATE UNIQUE INDEX IF NOT EXISTS idx_players_given_name ON players (${GIVEN_NAME_EXPR})`,
      );
    } catch {
      this.givenNameIndexUnique = false;
      console.warn(
        "[db] players contains duplicate given names; given-name UNIQUE index skipped (app-level check still enforced)",
      );
      this.db.exec(
        `CREATE INDEX IF NOT EXISTS idx_players_given_name_lookup ON players (${GIVEN_NAME_EXPR})`,
      );
    }
  }

  /** SAMEAS on the given (first) name, case-insensitive. */
  givenNameTaken(given: string): boolean {
    const row = this.db
      .prepare(`SELECT 1 FROM players WHERE ${GIVEN_NAME_EXPR} = lower(@given) LIMIT 1`)
      .get({ given });
    return row !== undefined;
  }

  /** SYS-platform-beta/bug-report-output-filtered: every stored character's full name (the words a forwarded report hides). */
  characterNames(): string[] {
    return (this.db.prepare("SELECT name FROM players").all() as { name: string }[]).map((r) => r.name);
  }

  private prepareStatements(): void {
    this.stmtInsert = this.db.prepare(`
      INSERT INTO players (
        name, race_id, class_id, gender, level, xp, xp_split, xp_overflow,
        str, int, wil, hea, agi, chr, cur_str, cur_int, cur_wil, cur_hea, cur_agi, cur_chr,
        hp, ma, sp,
        alignment, evil_points, evil_warnings, chat_prefs, pref_bits, max_pages, max_gossip, max_auction, messages_level, palette, broadcast_channel, statline_mode, lawful, hung_up, drag_slot_stale, half_minutes, lifetime_minutes, evil_gained, gang_items_gone, gang, gang_bits, lives, initial_hp_modifier, stat_points_remaining, max_hp, max_sp,
        room_map, room_x, room_y, room_z,
        copper, silver, gold, platinum, runic,
        inventory, key_ring, equipment, weapon, spellbook, attack_type, light_slot, light_value, no_topten, hidden, immortal,
        suicide_password, custom_statline, ability_grants, room_history, active_spells, poison, arena_hp, content_revision,
        hair_length, hair_color, eye_color,
        account_id, user_id
      ) VALUES (
        @name, @race_id, @class_id, @gender, @level, @xp, @xp_split, @xp_overflow,
        @str, @int, @wil, @hea, @agi, @chr, @cur_str, @cur_int, @cur_wil, @cur_hea, @cur_agi, @cur_chr,
        @hp, @ma, @sp,
        @alignment, @evil_points, @evil_warnings, @chat_prefs, @pref_bits, @max_pages, @max_gossip, @max_auction, @messages_level, @palette, @broadcast_channel, @statline_mode, @lawful, @hung_up, @drag_slot_stale, @half_minutes, @lifetime_minutes, @evil_gained, @gang_items_gone, @gang, @gang_bits, @lives, @initial_hp_modifier, @stat_points_remaining, @max_hp, @max_sp,
        @room_map, @room_x, @room_y, @room_z,
        @copper, @silver, @gold, @platinum, @runic,
        @inventory, @key_ring, @equipment, @weapon, @spellbook, @attack_type, @light_slot, @light_value, @no_topten, @hidden, @immortal,
        @suicide_password, @custom_statline, @ability_grants, @room_history, @active_spells, @poison, @arena_hp, @content_revision,
        @hair_length, @hair_color, @eye_color,
        @account_id, @user_id
      )
    `);

    this.stmtDelete = this.db.prepare(
      "DELETE FROM players WHERE id = @id",
    );

    this.stmtLoadByName = this.db.prepare(
      "SELECT * FROM players WHERE name = @name COLLATE NOCASE",
    );

    this.stmtLoadById = this.db.prepare(
      "SELECT * FROM players WHERE id = @id",
    );

    this.stmtTopByXp = this.db.prepare(
      "SELECT p.id, COALESCE(a.account_name, '') AS account_name, p.name, p.xp, p.xp_split, p.class_id, p.level, p.gender, p.no_topten, p.immortal, p.gang, COALESCE(a.is_bot, 0) AS is_bot " +
        "FROM players p LEFT JOIN accounts a ON a.id = p.account_id ORDER BY p.xp DESC",
    );

    this.stmtLoadByAccountId = this.db.prepare(
      "SELECT p.* FROM players p LEFT JOIN char_slots c ON c.id = p.user_id WHERE p.account_id = @account_id ORDER BY c.slot, p.id LIMIT 1",
    );
  }

  createPlayer(player: Player): number {
    this.flushSaves(); // SYS-platform-beta/save-writer-background: read barrier
    const result = this.stmtInsert.run({
      name: player.name,
      race_id: player.raceId,
      class_id: player.classId,
      gender: player.gender,
      level: player.level,
      xp: player.xp,
      xp_split: player.xpSplit ?? null,
      xp_overflow: player.xpOverflow,
      ...statColumns(player),
      hp: player.hp,
      ma: player.ma,
      sp: player.sp,
      alignment: player.alignment,
      evil_points: player.evilPoints,
      evil_warnings: player.evilWarnings ? 1 : 0,
      chat_prefs: chatPrefsBits(player),
      ...prefColumns(player),
      lawful: player.lawful ? 1 : 0,
      hung_up: player.hungUp ? 1 : 0,
      drag_slot_stale: player.dragging === null ? 0 : 1,
      half_minutes: player.halfMinutes ?? 0,
      lifetime_minutes: player.lifetimeMinutes ?? 0,
      evil_gained: player.evilGained ? 1 : 0,
      gang_items_gone: player.gangItemsGone ? 1 : 0,
      gang: player.gang,
      gang_bits: gangBits(player),
      lives: player.lives,
      initial_hp_modifier: player.initialHpModifier,
      stat_points_remaining: player.statPointsRemaining,
      max_hp: player.maxHp,
      max_sp: player.maxSp,
      room_map: player.room.map,
      room_x: player.room.x,
      room_y: player.room.y,
      room_z: player.room.z,
      copper: player.copper,
      silver: player.silver,
      gold: player.gold,
      platinum: player.platinum,
      runic: player.runic,
      inventory: serializeItems(player.inventory),
      key_ring: serializeItems(player.keyRing ?? []),
      equipment: serializeItems(player.equipment),
      weapon: player.weapon ? JSON.stringify(player.weapon) : "null",
      spellbook: JSON.stringify(player.spellbook),
      attack_type: player.attackType,
      light_slot: player.activeLightSlot,
      light_value: player.equippedLightValue,
      no_topten: player.noTopten ? 1 : 0,
      hidden: player.hidden ? 1 : 0,
      immortal: player.immortal ? 1 : 0,
      suicide_password: player.suicidePassword,
      custom_statline: player.customStatline,
      ability_grants: serializeGrants(player.abilityGrants),
      room_history: JSON.stringify((player.roomHistory ?? []).map((r) => [r.map, r.x, r.y, r.z])),
      active_spells: serializeActiveSpells(player.activeSpells),
      poison: player.poison ?? 0,
      arena_hp: player.arenaHp ?? 0,
      content_revision: player.contentRevision ?? null,
      hair_length: player.hairLength,
      hair_color: player.hairColor,
      eye_color: player.eyeColor,
      account_id: player.accountId,
      user_id: player.userId ?? null,
    });
    const id = Number(result.lastInsertRowid);
    // the books written for the user-id while it had no character are the new character's (SYS-gangs/shop-stocker-account-key)
    if (player.userId) {
      this.db.prepare(`INSERT INTO bank_accounts (player_id, shop_id, balance) SELECT ?, shop_id, balance FROM user_bankbooks
        WHERE user_id = ? ON CONFLICT (player_id, shop_id) DO UPDATE SET balance = excluded.balance`).run(id, player.userId);
      this.db.prepare("DELETE FROM user_bankbooks WHERE user_id = ?").run(player.userId);
    }
    return id;
  }

  /**
   * The gang verbs' user-file writes (remove_offline_user_from_gang, offline PROMOTE / DEMOTE: :~380, :~7000)
   * only the gang name and the gang bits change in the record, so only those columns are written (a `rowToPlayer` Player has
   * no derived stats, and a whole-row save would write them as 0).
   */
  saveGangFields(player: Player): void {
    this.flushSaves(); // SYS-platform-beta/save-writer-background: read barrier
    this.db.prepare("UPDATE players SET gang = ?, gang_bits = ? WHERE id = ?").run(player.gang, gangBits(player), player.id);
  }

  /** One IMMEDIATE transaction on this connection (data/db/tx.ts says why). */
  private tx<A extends unknown[], R>(fn: (...args: A) => R): (...args: A) => R {
    return immediateTx(this.db, fn);
  }

  /** Append one death (SYS-platform-beta/death-history): one small insert, at the death only. */
  recordDeath(playerId: number, d: { at: number; roomName: string | null; cause: string; level: number }): void {
    this.db.prepare("INSERT INTO player_deaths (player_id, at, room_name, cause, level) VALUES (?, ?, ?, ?, ?)")
      .run(playerId, d.at, d.roomName, d.cause, d.level);
  }

  /** A character's recorded deaths, newest first (one indexed query; the client's Deaths section, on open). */
  listDeaths(playerId: number, limit = 200): { at: number; roomName: string | null; cause: string; level: number }[] {
    const rows = this.db
      .prepare("SELECT at, room_name, cause, level FROM player_deaths WHERE player_id = ? ORDER BY id DESC LIMIT ?")
      .all(playerId, limit) as { at: number; room_name: string; cause: string; level: number }[];
    return rows.map((r) => ({ at: r.at, roomName: r.room_name, cause: r.cause, level: r.level }));
  }

  /** The rooms a saved character has been in (SYS-platform-beta/visited-rooms-tracking); empty when none are saved. */
  loadVisited(playerId: number): VisitedRooms {
    this.flushSaves();
    const r = this.db.prepare("SELECT rooms FROM player_visited WHERE player_id = ?").get(playerId) as { rooms: string } | undefined;
    return VisitedRooms.decode(r?.rooms);
  }

  /**
   * Every saved record in WCCUSERS key-0 order (the BBS user id, a binary zstring key): the account name, byte order, then the slot (ADR-0024); a record
   * with no account last, by id. Pass 1a of the nightly cleanup reads deed holders in this order (the last holder wins,
   * SYS-gangs/ganghouse-cleanup). `account_name` comes back with each row.
   */
  loadAllRowsByUserId(): (PlayerRow & { account_name: string | null })[] {
    this.flushSaves(); // SYS-platform-beta/save-writer-background: read barrier
    return this.db.prepare(
      "SELECT p.*, a.account_name FROM players p LEFT JOIN accounts a ON a.id = p.account_id LEFT JOIN char_slots c ON c.id = p.user_id ORDER BY a.account_name IS NULL, a.account_name COLLATE BINARY, c.slot, p.id",
    ).all() as (PlayerRow & { account_name: string | null })[];
  }

  /** Every saved record, in id order (the nightly cleanup's `Get First`/`Get Next` walk over WCCUSERS). */
  loadAllRows(): PlayerRow[] {
    this.flushSaves(); // SYS-platform-beta/save-writer-background: read barrier
    return selectAllPlayerRows(this.db);
  }

  /**
   * Every saved record in WCCUSERS key-2 duplicate-chain order (`exp_seq`: creation, then moved last on each experience change;
   * SYS-gangs/btrieve-dup-update-order). The BROADGANG member list sorts these by experience, so equal experience keeps this order.
   */
  loadRowsInExpChainOrder(): PlayerRow[] {
    this.flushSaves(); // SYS-platform-beta/save-writer-background: read barrier
    return this.db.prepare("SELECT * FROM players ORDER BY exp_seq, id").all() as PlayerRow[];
  }

  /**
   * Write back ONLY the fields the nightly cleanup's per-player pass changes (world/nightlyCleanup.ts),
   * so the offline record round-trips nothing else through the Player mapper.
   */
  saveNightlyCleanupFields(player: Player): void {
    this.flushSaves(); // SYS-platform-beta/save-writer-background: read barrier
    this.db
      .prepare(
        `UPDATE players SET evil_points = @evil_points, half_minutes = @half_minutes,
           lifetime_minutes = @lifetime_minutes, evil_gained = @evil_gained, gang_items_gone = @gang_items_gone, gang_bits = @gang_bits,
           inventory = @inventory, key_ring = @key_ring, equipment = @equipment, weapon = @weapon,
           room_map = @room_map, room_x = @room_x, room_y = @room_y, room_z = @room_z WHERE id = @id`,
      )
      .run({
        id: player.id,
        evil_points: player.evilPoints,
        half_minutes: player.halfMinutes ?? 0,
        lifetime_minutes: player.lifetimeMinutes ?? 0,
        evil_gained: player.evilGained ? 1 : 0,
        gang_items_gone: player.gangItemsGone ? 1 : 0,
        gang_bits: gangBits(player),
        inventory: serializeItems(player.inventory),
        key_ring: serializeItems(player.keyRing ?? []),
        equipment: serializeItems(player.equipment),
        weapon: JSON.stringify(player.weapon),
        room_map: player.room.map,
        room_x: player.room.x,
        room_y: player.room.y,
        room_z: player.room.z ?? 0,
      });
  }

  /**
   * Write back ONLY the fields `reconcileSave` changes (player/contentReconcile.ts `reconcileOfflineSaves`), so an offline
   * record round-trips nothing else and the `exp_seq` order is untouched (SYS-platform-beta/editor-offline-save-readers).
   */
  saveContentReconcileFields(player: Player): void {
    this.flushSaves(); // SYS-platform-beta/save-writer-background: read barrier
    this.db.prepare(RECONCILE_FIELDS_UPDATE).run({ id: player.id, ...reconcileFieldValues(player) });
  }

  /**
   * Saves from before the cur_* columns: write the current stats `current` gives for each (player/currentStats.ts, at boot).
   * Returns how many rows it filled; none is left after one run, since every insert and save writes the columns.
   */
  fillCurrentStats(current: (player: Player) => Player["stats"]): number {
    this.flushSaves(); // SYS-platform-beta/save-writer-background: read barrier
    const rows = this.db.prepare("SELECT * FROM players WHERE cur_str IS NULL").all() as PlayerRow[];
    const write = this.db.prepare(CURRENT_STATS_UPDATE);
    this.tx(() => {
      for (const row of rows) {
        const p = rowToPlayer(row);
        write.run({ id: row.id, ...currentStatColumns(current(p)) });
      }
    })();
    return rows.length;
  }

  deletePlayer(id: number): void {
    this.flushSaves(); // SYS-platform-beta/save-writer-background: read barrier
    this.stmtDelete.run({ id });
  }

  loadByName(name: string): PlayerRow | undefined {
    this.flushSaves(); // SYS-platform-beta/save-writer-background: read barrier
    return this.stmtLoadByName.get({ name }) as PlayerRow | undefined;
  }

  loadById(id: number): PlayerRow | undefined {
    this.flushSaves(); // SYS-platform-beta/save-writer-background: read barrier
    return this.stmtLoadById.get({ id }) as PlayerRow | undefined;
  }

  loadTopByXp(): LeaderboardRow[] {
    this.flushSaves(); // SYS-platform-beta/save-writer-background: read barrier
    return this.stmtTopByXp.all() as LeaderboardRow[];
  }

  /** Rename a saved character (offline); false when the new name is taken. */
  renamePlayer(id: number, name: string): boolean {
    this.flushSaves(); // SYS-platform-beta/save-writer-background: read barrier
    try {
      return this.db.prepare("UPDATE players SET name = ? WHERE id = ?").run(name, id).changes > 0;
    } catch (err) {
      if (String(err).includes("UNIQUE")) return false;
      throw err;
    }
  }

  /** Delete one character and its bank rows (the account and the slot record stay). */
  deleteCharacterRows(playerId: number): boolean {
    this.flushSaves(); // SYS-platform-beta/save-writer-background: read barrier
    return this.tx(() => {
      const row = this.loadById(playerId);
      if (!row) return false;
      this.db.prepare("DELETE FROM bank_accounts WHERE player_id = ?").run(playerId);
      if (row.user_id !== null && row.user_id !== undefined) this.db.prepare("DELETE FROM user_bankbooks WHERE user_id = ?").run(row.user_id);
      return this.db.prepare("DELETE FROM players WHERE id = ?").run(playerId).changes > 0;
    })();
  }

  /** Delete the character(s) of an account and their bank rows (the account stays); returns how many characters went. */
  deletePlayersOfAccount(accountId: number): number {
    this.flushSaves(); // SYS-platform-beta/save-writer-background: read barrier
    return this.tx(() => {
      this.db
        .prepare("DELETE FROM bank_accounts WHERE player_id IN (SELECT id FROM players WHERE account_id = ?)")
        .run(accountId);
      // delete_users_bankbooks(userid): every book of the user-id, a held one too (SYS-gangs/shop-stocker-account-key)
      this.db.prepare("DELETE FROM user_bankbooks WHERE user_id IN (SELECT id FROM char_slots WHERE account_id = ?)").run(accountId);
      return this.db.prepare("DELETE FROM players WHERE account_id = ?").run(accountId).changes;
    })();
  }

  /** The account's first character by slot (admin paths that name an account). */
  loadByAccountId(accountId: number): PlayerRow | undefined {
    this.flushSaves(); // SYS-platform-beta/save-writer-background: read barrier
    return this.stmtLoadByAccountId.get({ account_id: accountId }) as PlayerRow | undefined;
  }

  loadByUserId(userId: number): PlayerRow | undefined {
    this.flushSaves(); // SYS-platform-beta/save-writer-background: read barrier
    return this.db.prepare("SELECT * FROM players WHERE user_id = ?").get(userId) as PlayerRow | undefined;
  }

  // --- character slots (SYS-platform-beta/account-characters-model, ADR-0024 §7) ---

  /** The account's slot records, by slot number, each with its character if it has one. */
  listSlots(accountId: number): CharSlotRow[] {
    this.flushSaves(); // SYS-platform-beta/save-writer-background: read barrier
    return this.db.prepare(
      `SELECT c.id AS user_id, c.slot, c.kept_exp_billions IS NOT NULL OR c.kept_evil IS NOT NULL OR c.permanent_settings IS NOT NULL AS retained,
              p.id AS player_id, p.name, p.race_id, p.class_id, p.level, p.lives, p.room_map, p.room_x, p.updated_at AS last_saved,
              p.hair_length, p.hair_color, p.eye_color, p.gender, p.avatar, p.equipment, p.weapon
         FROM char_slots c LEFT JOIN players p ON p.user_id = c.id
        WHERE c.account_id = ? ORDER BY c.slot`,
    ).all(accountId) as CharSlotRow[];
  }

  /**
   * Offline play's armed run (ADR-0027 decision 3): the run spec the player opted in with, as the client's JSON text, or null.
   * Kept with the character's client settings (gone with the character) but never sent with them (`clientSettings`).
   */
  offlineRun(playerId: number): string | null {
    const r = this.db.prepare("SELECT value FROM character_settings WHERE player_id = ? AND part = ?").get(playerId, OFFLINE_RUN_PART) as { value: string } | undefined;
    return r?.value ?? null;
  }

  setOfflineRun(playerId: number, value: string | null): void {
    if (value === null) this.db.prepare("DELETE FROM character_settings WHERE player_id = ? AND part = ?").run(playerId, OFFLINE_RUN_PART);
    else this.db.prepare(
      `INSERT INTO character_settings (player_id, part, value, updated_at) VALUES (?, ?, ?, ?)
       ON CONFLICT (player_id, part) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
    ).run(playerId, OFFLINE_RUN_PART, value, this.clock.isoNow());
  }

  /** The character's last offline run report as stored (offline/offlineReport.ts parses it); null with none. */
  offlineReport(playerId: number): string | null {
    const r = this.db.prepare("SELECT value FROM character_settings WHERE player_id = ? AND part = ?").get(playerId, OFFLINE_REPORT_PART) as { value: string } | undefined;
    return r?.value ?? null;
  }

  setOfflineReport(playerId: number, value: string): void {
    this.db.prepare(
      `INSERT INTO character_settings (player_id, part, value, updated_at) VALUES (?, ?, ?, ?)
       ON CONFLICT (player_id, part) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
    ).run(playerId, OFFLINE_REPORT_PART, value, this.clock.isoNow());
  }

  /** The client settings of a character and of its account (net/clientSettings.ts), as stored. */
  clientSettings(accountId: number, playerId: number): { scope: "character" | "account"; part: string; value: string }[] {
    const own = this.db.prepare(`SELECT part, value FROM character_settings WHERE player_id = ? AND part NOT IN ${SERVER_PARTS_SQL} ORDER BY part`).all(playerId) as { part: string; value: string }[];
    const shared = this.db.prepare("SELECT part, value FROM account_settings WHERE account_id = ? ORDER BY part").all(accountId) as { part: string; value: string }[];
    return [...own.map((r) => ({ scope: "character" as const, ...r })), ...shared.map((r) => ({ scope: "account" as const, ...r }))];
  }

  /**
   * Store one client-settings part (player null = the account's); false, and nothing stored, when the account's parts would
   * then hold more than `maxChars` together.
   */
  putClientSetting(accountId: number, playerId: number | null, part: string, value: string, maxChars: number): boolean {
    return this.tx(() => {
      const total = (this.db.prepare(
        `SELECT COALESCE(SUM(LENGTH(value)), 0) AS n FROM (
           SELECT value FROM character_settings cs JOIN players p ON p.id = cs.player_id
            WHERE p.account_id = ? AND NOT (cs.player_id = ? AND cs.part = ?) AND cs.part NOT IN ${SERVER_PARTS_SQL}
           UNION ALL
           SELECT value FROM account_settings WHERE account_id = ? AND NOT (? IS NULL AND part = ?))`,
      ).get(accountId, playerId ?? -1, part, accountId, playerId, part) as { n: number }).n;
      if (total + value.length > maxChars) return false;
      const now = this.clock.isoNow();
      if (playerId === null) {
        this.db.prepare(
          `INSERT INTO account_settings (account_id, part, value, updated_at) VALUES (?, ?, ?, ?)
           ON CONFLICT (account_id, part) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
        ).run(accountId, part, value, now);
      } else {
        this.db.prepare(
          `INSERT INTO character_settings (player_id, part, value, updated_at) VALUES (?, ?, ?, ?)
           ON CONFLICT (player_id, part) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
        ).run(playerId, part, value, now);
      }
      return true;
    })();
  }

  /** Store the avatar's cosmetic picks (player/avatarCosmetics.ts `formatCosmetics`); a cosmetic, outside the game save. */
  setAvatarCosmetics(playerId: number, stored: string): void {
    this.db.prepare("UPDATE players SET avatar = ? WHERE id = ?").run(stored, playerId);
  }

  /** The slot record `slot` of the account, made on first use. */
  ensureSlot(accountId: number, slot: number): number {
    this.db.prepare("INSERT OR IGNORE INTO char_slots (account_id, slot) VALUES (?, ?)").run(accountId, slot);
    return (this.db.prepare("SELECT id FROM char_slots WHERE account_id = ? AND slot = ?").get(accountId, slot) as { id: number }).id;
  }

  /** The slot record `userId` when it belongs to the account. */
  slotOf(accountId: number, userId: number): { id: number; slot: number } | undefined {
    return this.db.prepare("SELECT id, slot FROM char_slots WHERE id = ? AND account_id = ?").get(userId, accountId) as
      | { id: number; slot: number } | undefined;
  }

  // --- the save queue (db/saveQueue.ts) ---
  savePlayers(players: Iterable<Player>, onError: (player: Player, err: unknown) => void): void { this.saves.savePlayers(players, onError); }
  savePlayer(player: Player): void { this.saves.savePlayer(player); }
  savePlayerNow(player: Player): void { this.saves.savePlayerNow(player); }
  commitSaves(): void { this.saves.commitSaves(); }
  /** The read barrier (db/saveQueue.ts `flushSaves` says what it covers). */
  flushSaves(): void { this.saves.flushSaves(); }
  savesOnDisk(): Promise<void> { return this.saves.savesOnDisk(); }
  saveWriterKind(): SaveWriterKind { return this.saves.saveWriterKind(); }
  /** Tests only: the worker writer, for crash injection. */
  get workerWriterForTests(): WorkerSaveWriter | null { return this.saves.workerWriterForTests; }

  // --- bankbooks (db/stores/banks.ts) ---
  bankHoldersByShop(): Map<number, number> { return this.bankStore.bankHoldersByShop(); }
  firstBankBookFrom(playerId: number, bank: number): { bank: number; balance: number } | undefined { return this.bankStore.firstBankBookFrom(playerId, bank); }
  getBankBalance(playerId: number, shopId: number): number { return this.bankStore.getBankBalance(playerId, shopId); }
  listBankAccounts(playerId: number): { shopId: number; balance: number }[] { return this.bankStore.listBankAccounts(playerId); }
  setBankBalance(playerId: number, shopId: number, balance: number): void { this.bankStore.setBankBalance(playerId, shopId, balance); }
  bankShopIds(): number[] { return this.bankStore.bankShopIds(); }
  moveBankShop(from: number, to: number, cap: number): number { return this.bankStore.moveBankShop(from, to, cap); }
  getUserBook(userId: number, shopId: number): number { return this.bankStore.getUserBook(userId, shopId); }
  setUserBook(userId: number, shopId: number, balance: number): void { this.bankStore.setUserBook(userId, shopId, balance); }
  deleteBankAccounts(playerId: number): void { this.bankStore.deleteBankAccounts(playerId); }

  // --- world persistence (db/stores/worldSnapshot.ts) ---
  loadKillStamps(): [number, number][] { return this.worldStore.loadKillStamps(); }
  markKilled(templateId: number, killMinute: number): void { this.worldStore.markKilled(templateId, killMinute); }
  loadShopStock(): PersistedShopStock[] { return this.worldStore.loadShopStock(); }
  loadLegacyShopStock(): LegacyShopStock[] { return this.worldStore.loadLegacyShopStock(); }
  clearLegacyShopStock(): void { this.worldStore.clearLegacyShopStock(); }
  loadGangs(): GangRecord[] { return this.worldStore.loadGangs(); }
  gangSink(): GangSink { return this.worldStore.gangSink(); }
  loadGangShops(): PersistedGangShop[] { return this.worldStore.loadGangShops(); }
  saveGangShop(shop: PersistedGangShop): void { this.worldStore.saveGangShop(shop); }
  saveShopStock(row: PersistedShopStock): void { this.worldStore.saveShopStock(row); }
  hasItemCountSnapshot(): boolean { return this.worldStore.hasItemCountSnapshot(); }
  loadItemCounts(): [number, number][] { return this.worldStore.loadItemCounts(); }
  saveItemCounts(entries: [number, number][]): void { this.worldStore.saveItemCounts(entries); }
  hasActiveMonsterSnapshot(): boolean { return this.worldStore.hasActiveMonsterSnapshot(); }
  clearActiveMonsters(): void { this.worldStore.clearActiveMonsters(); }
  loadActiveMonsters(): SavedMonster[] { return this.worldStore.loadActiveMonsters(); }
  hasRoomSnapshot(): boolean { return this.worldStore.hasRoomSnapshot(); }
  roomSnapshotVersion(): string { return this.worldStore.roomSnapshotVersion(); }
  loadRoomStates(): SavedRoom[] { return this.worldStore.loadRoomStates(); }
  saveWorldSnapshot(entries: [number, number][], monsters: SavedMonster[], rooms?: SavedRoom[], contentRevision?: number | null): void { this.worldStore.saveWorldSnapshot(entries, monsters, rooms, contentRevision); }
  worldSnapshotContentRevision(): number | null { return this.worldStore.worldSnapshotContentRevision(); }

  // --- accounts (db/stores/accounts.ts) ---
  findAccount(accountName: string): AccountRow | undefined { return this.accountStore.findAccount(accountName); }
  createAccount(accountName: string, passwordHash: string): AccountRow { return this.accountStore.createAccount(accountName, passwordHash); }
  createAccountWithInvite(accountName: string, passwordHash: string, inviteCode: string): AccountRow | null { return this.accountStore.createAccountWithInvite(accountName, passwordHash, inviteCode); }
  setAccountPassword(accountId: number, passwordHash: string, tempUntil: string | null = null): void { this.accountStore.setAccountPassword(accountId, passwordHash, tempUntil); }
  rehashAccountPassword(accountId: number, oldHash: string, passwordHash: string, tempUntil: string | null): boolean { return this.accountStore.rehashAccountPassword(accountId, oldHash, passwordHash, tempUntil); }
  setLastSignIn(accountId: number): void { this.accountStore.setLastSignIn(accountId); }
  setPrivacyAccepted(accountId: number, version: number): void { this.accountStore.setPrivacyAccepted(accountId, version); }
  idleCandidates(): { id: number; account_name: string; lastActive: string; idle_erase_at: string | null; idle_warned: number }[] { return this.accountStore.idleCandidates(); }
  setIdleWarned(accountId: number, eraseAt: string, warned: number): void { this.accountStore.setIdleWarned(accountId, eraseAt, warned); }
  clearIdleErases(all: boolean): number { return this.accountStore.clearIdleErases(all); }
  privacyCounts(version: number): { accounts: number; accepted: number } { return this.accountStore.privacyCounts(version); }
  idleReport(cutoffIso: string): { warned: { account_name: string; idle_erase_at: string; idle_warned: number }[]; unwarnable: number } { return this.accountStore.idleReport(cutoffIso); }
  exportAccount(accountId: number): Record<string, unknown> | undefined { return this.accountStore.exportAccount(accountId); }
  setRecoveryHash(accountId: number, hash: string | null): void { this.accountStore.setRecoveryHash(accountId, hash); }
  setDeletingAt(accountId: number, iso: string | null): void { this.accountStore.setDeletingAt(accountId, iso); }
  noteEraseFailure(accountId: number, error: string): void { this.accountStore.noteEraseFailure(accountId, error); }
  listErasedIssues(): { id: number; url: string; created_at: string }[] { return this.accountStore.listErasedIssues(); }
  deleteErasedIssue(id: number): void { this.accountStore.deleteErasedIssue(id); }
  pendingDeletions(dueBy?: string): PendingDeletion[] { return this.accountStore.pendingDeletions(dueBy); }
  offlineBank(accountId: number): number { return this.accountStore.offlineBank(accountId); }
  addOfflineBank(accountId: number, seconds: number, capSec: number): number { return this.accountStore.addOfflineBank(accountId, seconds, capSec); }
  addOfflineBankMany(accountIds: Iterable<number>, seconds: number, capSec: number): void { this.accountStore.addOfflineBankMany(accountIds, seconds, capSec); }
  deleteAccountCompletely(accountId: number): boolean { return this.accountStore.deleteAccountCompletely(accountId); }
  keptExp(userId: number): { billions: number; remainder: number } | undefined { return this.accountStore.keptExp(userId); }
  setKeptExp(userId: number, pair: { billions: number; remainder: number } | null): void { this.accountStore.setKeptExp(userId, pair); }
  permanentSettings(userId: number): PermanentSettings | undefined { return this.accountStore.permanentSettings(userId); }
  setPermanentSettings(userId: number, settings: PermanentSettings | null): void { this.accountStore.setPermanentSettings(userId, settings); }
  keptEvil(userId: number): number | undefined { return this.accountStore.keptEvil(userId); }
  setKeptEvil(userId: number, evil: number | null): void { this.accountStore.setKeptEvil(userId, evil); }
  setAccountEmail(accountId: number, email: string | null): void { this.accountStore.setAccountEmail(accountId, email); }
  markEmailVerified(accountId: number): void { this.accountStore.markEmailVerified(accountId); }
  setEmailNotices(accountId: number, on: boolean): void { this.accountStore.setEmailNotices(accountId, on); }
  accountsByVerifiedEmail(email: string): AccountRow[] { return this.accountStore.accountsByVerifiedEmail(email); }
  emailConfirmedElsewhere(email: string, accountId: number | null): boolean { return this.accountStore.emailConfirmedElsewhere(email, accountId); }
  sharedVerifiedEmails(): { email: string; accounts: string[] }[] { return this.accountStore.sharedVerifiedEmails(); }
  findAccountById(accountId: number): AccountRow | undefined { return this.accountStore.findAccountById(accountId); }
  emailCounts(): { withAddress: number; verified: number; optedIn: number } { return this.accountStore.emailCounts(); }
  createAccountConfirmed(name: string, passwordHash: string, invite: string | null, email: string | null): AccountRow | null { return this.accountStore.createAccountConfirmed(name, passwordHash, invite, email); }
  setConfirmedEmail(accountId: number, email: string): void { this.accountStore.setConfirmedEmail(accountId, email); }
  accountName(accountId: number): string | undefined { return this.accountStore.accountName(accountId); }
  listAccounts(query = "", withBots = false): AccountListRow[] { return this.accountStore.listAccounts(query, withBots); }
  allAccountIds(): number[] { return this.accountStore.allAccountIds(); }

  /** SQLite's online backup to `path` (SYS-platform-beta/backups): consistent while the server keeps writing. */
  /**
   * SQLite's online backup of this connection. Saves are flushed first, and written on this connection until the copy is done:
   * a write from another connection (the save worker) would restart the copy (SYS-platform-beta/save-writer-background).
   */
  backupTo(path: string): Promise<unknown> {
    this.flushSaves();
    return this.saves.whileBackingUp(() => this.db.backup(path));
  }

  /**
   * Every queued save is written, the save worker stops, then the connection closes. Idempotent. SYS-platform-beta/
   * players-db-wal-mode: a full checkpoint first, so a clean stop leaves players.db whole with an empty -wal (SQLite removes it
   * when the last connection closes; a console CLI still attached keeps it, and deploy/update.mjs reads through it).
   * `checkpoint: false` leaves the -wal to the connections still open (or to SQLite's own close, if this is the last one): only
   * for a process that ran nothing but a lookup (SYS-platform-beta/admin-lookup-no-db).
   */
  close({ checkpoint = true }: { checkpoint?: boolean } = {}): void {
    if (this.db.open) {
      this.flushSaves();
      this.saves.closeWriter();
      if (checkpoint) try {
        this.db.pragma("wal_checkpoint(TRUNCATE)");
      } catch {
        // busy (a reader holds it): the close's own checkpoint, or the next open, folds it in
      }
    }
    this.db.close();
  }
}
