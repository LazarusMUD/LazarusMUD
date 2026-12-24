/**
 * Bot accounts (`bot_accounts`, accounts.is_bot), on PlayerDatabase's connection as
 * `db.bots`. Moved verbatim from data/database.ts (SYS-platform-beta/split-server-and-database-files).
 */
import type Database from "better-sqlite3";
import type { Clock } from "../../../util/rng.js";
import type { PlayerDatabase } from "../../database.js";
import type { AccountRow, BotAttackedResponse, BotRecord, ActiveBotRow, RetiredBotRow } from "../rows.js";
import { immediateTx } from "../tx.js";

/** What BotStore reaches on PlayerDatabase. */
export type BotStoreHost = Pick<PlayerDatabase, "findAccount" | "findAccountById" | "flushSaves">;

export class BotStore {
  constructor(
    private readonly db: Database.Database,
    private readonly clock: Clock,
    /** The account reads and the save flush a bot change goes through first. */
    private readonly host: BotStoreHost,
  ) {}

  /** One IMMEDIATE transaction on PlayerDatabase's connection (data/db/tx.ts). */
  private tx<A extends unknown[], R>(fn: (...args: A) => R): (...args: A) => R {
    return immediateTx(this.db, fn);
  }

  /**
   * A bot's account and its `bots` row, in one transaction. The password stays empty, so no password matches it, and the
   * sign-in paths refuse a bot account before any password check. Returns null when the name is taken.
   */
  createBotAccount(accountName: string, homeTz: string, attacked: BotAttackedResponse): AccountRow | null {
    return this.tx((): AccountRow | null => {
      if (this.host.findAccount(accountName)) return null;
      const id = Number(
        this.db.prepare("INSERT INTO accounts (account_name, password, is_bot) VALUES (?, '', 1)").run(accountName).lastInsertRowid,
      );
      this.db.prepare("INSERT INTO bots (account_id, home_tz, attacked, created_at) VALUES (?, ?, ?, ?)")
        .run(id, homeTz, attacked, this.clock.isoNow());
      return this.host.findAccountById(id) ?? null;
    })();
  }

  /** The active (not retired) bots, oldest first, with their character when it exists. */
  listActiveBots(): ActiveBotRow[] {
    this.host.flushSaves(); // SYS-platform-beta/save-writer-background: read barrier
    return this.db.prepare(
      `SELECT b.account_id, a.account_name, b.home_tz, b.attacked, b.created_at, p.id AS player_id, p.name, p.race_id, p.class_id, p.level,
              b.cap, b.left_at
         FROM bots b JOIN accounts a ON a.id = b.account_id LEFT JOIN players p ON p.account_id = b.account_id
        WHERE b.retired_at IS NULL ORDER BY b.account_id`,
    ).all() as ActiveBotRow[];
  }

  /** A bot left the game now: its rest starts (SYS-platform-beta/bots-rest-survives-restart). */
  setBotLeft(accountId: number, at: number): void {
    this.db.prepare("UPDATE bots SET left_at = ? WHERE account_id = ?").run(at, accountId);
  }

  /** Store an active bot's level cap (SYS-platform-beta/bots-governor, ADR-0031 d4). */
  setBotCap(accountId: number, cap: number): void {
    this.db.prepare("UPDATE bots SET cap = ? WHERE account_id = ? AND retired_at IS NULL").run(cap, accountId);
  }

  /**
   * The levels of human characters (accounts that aren't bots) last saved at or after `sinceIso` (SYS-platform-beta/
   * bots-governor). A character is saved while it plays and when it leaves, so its last save is when it last played.
   * `players.updated_at` is SQLite's own UTC time ("YYYY-MM-DD HH:MM:SS"); julianday compares it with the ISO cutoff.
   * Immortal (sysop) characters are left out: a test character at an odd level would move every bot's cap. A sysop `set` on
   * an offline character also saves it, so it counts as played that day (rare; accepted).
   */
  recentHumanLevels(sinceIso: string): number[] {
    this.host.flushSaves(); // SYS-platform-beta/save-writer-background: read barrier
    return (this.db.prepare(
      `SELECT p.level FROM players p LEFT JOIN accounts a ON a.id = p.account_id
        WHERE COALESCE(a.is_bot, 0) = 0 AND COALESCE(p.immortal, 0) = 0 AND julianday(p.updated_at) >= julianday(?)`,
    ).all(sinceIso) as { level: number }[]).map((r) => r.level);
  }

  /** Retired bots, the latest first (SYS-platform-beta/bots-console-page). */
  listRetiredBots(): RetiredBotRow[] {
    this.host.flushSaves(); // SYS-platform-beta/save-writer-background: read barrier
    return this.db.prepare(
      `SELECT b.account_id, a.account_name, p.name, p.level, b.created_at, b.retired_at
         FROM bots b JOIN accounts a ON a.id = b.account_id LEFT JOIN players p ON p.account_id = b.account_id
        WHERE b.retired_at IS NOT NULL ORDER BY b.retired_at DESC, b.account_id DESC`,
    ).all() as RetiredBotRow[];
  }

  countActiveBots(): number {
    return (this.db.prepare("SELECT COUNT(*) AS n FROM bots WHERE retired_at IS NULL").get() as { n: number }).n;
  }

  /** Retire the account's bot for good (out of lives, ADR-0031 d8). A no-op for a player's account. Returns whether it did. */
  retireBot(accountId: number): boolean {
    return this.db.prepare("UPDATE bots SET retired_at = ? WHERE account_id = ? AND retired_at IS NULL")
      .run(this.clock.isoNow(), accountId).changes > 0;
  }

  /** Retire every active bot whose character is gone some other way (a sysop's wipe): it has nothing left to play. */
  retireOrphanBots(): number {
    return this.db.prepare(
      `UPDATE bots SET retired_at = ? WHERE retired_at IS NULL
          AND NOT EXISTS (SELECT 1 FROM players p WHERE p.account_id = bots.account_id)`,
    ).run(this.clock.isoNow()).changes;
  }

  isBotAccount(accountId: number): boolean {
    return !!this.db.prepare("SELECT 1 FROM accounts WHERE id = ? AND is_bot = 1").get(accountId);
  }

  /** The bot's own record (active or retired), or undefined for a player's account. */
  botRecord(accountId: number): BotRecord | undefined {
    return this.db.prepare("SELECT home_tz, attacked, created_at, retired_at, cap FROM bots WHERE account_id = ?").get(accountId) as
      | BotRecord | undefined;
  }
}
