/**
 * Bankbooks: character books (`bank_accounts`) and the books a user-id holds for its next character (`user_bankbooks`),
 * on PlayerDatabase's connection. Moved verbatim from data/database.ts (SYS-platform-beta/engine-database-ts-split);
 * PlayerDatabase keeps the same methods and hands them here.
 */
import type Database from "better-sqlite3";
import type { PlayerDatabase } from "../../database.js";
import { selectBankHoldersByShop } from "../playerRows.js";

export class BankStore {
  private readonly stmtGetBank: Database.Statement;
  private readonly stmtListBanks: Database.Statement;
  private readonly stmtSetBank: Database.Statement;
  private readonly stmtDeleteBanks: Database.Statement;

  constructor(private readonly db: Database.Database, private readonly host: PlayerDatabase) {
    this.stmtGetBank = this.db.prepare(
      "SELECT balance FROM bank_accounts WHERE player_id = @player_id AND shop_id = @shop_id",
    );
    // display_users_bankbooks: the player's books in bank-number key order, at most MAXBOOKS (30).
    this.stmtListBanks = this.db.prepare(
      "SELECT shop_id, balance FROM bank_accounts WHERE player_id = @player_id ORDER BY shop_id LIMIT 30",
    );
    this.stmtSetBank = this.db.prepare(
      `INSERT INTO bank_accounts (player_id, shop_id, balance)
       VALUES (@player_id, @shop_id, @balance)
       ON CONFLICT (player_id, shop_id) DO UPDATE SET balance = @balance`,
    );
    this.stmtDeleteBanks = this.db.prepare(
      "DELETE FROM bank_accounts WHERE player_id = @player_id",
    );
  }

  /** Per bank (shop id), how many characters and users keep a non-zero balance there (the content editor's live-use check). */
  bankHoldersByShop(): Map<number, number> {
    this.host.flushSaves(); // read barrier, as loadAllRows
    return selectBankHoldersByShop(this.db);
  }

  /** The character's first bankbook at or after bank `bank` (WCCBANKS key 0 = user id + bank number; GE search). */
  firstBankBookFrom(playerId: number, bank: number): { bank: number; balance: number } | undefined {
    const row = this.db.prepare("SELECT shop_id, balance FROM bank_accounts WHERE player_id = ? AND shop_id >= ? ORDER BY shop_id LIMIT 1")
      .get(playerId, bank) as { shop_id: number; balance: number } | undefined;
    return row ? { bank: row.shop_id, balance: row.balance } : undefined;
  }

  getBankBalance(playerId: number, shopId: number): number {
    const row = this.stmtGetBank.get({ player_id: playerId, shop_id: shopId }) as { balance: number } | undefined;
    return row?.balance ?? 0;
  }

  /** Every saved bankbook of the character, bank-number order, at most 30 (MAXBOOKS). */
  listBankAccounts(playerId: number): { shopId: number; balance: number }[] {
    return (this.stmtListBanks.all({ player_id: playerId }) as { shop_id: number; balance: number }[]).map((r) => ({
      shopId: r.shop_id,
      balance: r.balance,
    }));
  }

  setBankBalance(playerId: number, shopId: number, balance: number): void {
    this.stmtSetBank.run({ player_id: playerId, shop_id: shopId, balance });
  }

  /** Every bank (shop id) any character book or held slot book names (player/contentReconcile.ts reconcileBankShops). */
  bankShopIds(): number[] {
    this.host.flushSaves(); // read barrier, as loadAllRows
    return (this.db.prepare("SELECT shop_id FROM bank_accounts UNION SELECT shop_id FROM user_bankbooks ORDER BY shop_id").all() as { shop_id: number }[])
      .map((r) => r.shop_id);
  }

  /**
   * A deleted bank's books move to its replacement, added to a book already kept there (SYS-platform-beta/editor-p1-save-content-revision),
   * the sum clamped to `cap` (commands/bank.ts `bookCap`; SYS-platform-beta/editor-bank-merge-cap). Returns the books clamped.
   */
  moveBankShop(from: number, to: number, cap: number): number {
    this.host.flushSaves();
    return this.db.transaction(() => {
      const over = (table: string, key: string) => (this.db.prepare(`SELECT COUNT(*) AS n FROM ${table} f
        LEFT JOIN ${table} t ON t.${key} = f.${key} AND t.shop_id = ? WHERE f.shop_id = ? AND f.balance + COALESCE(t.balance, 0) > ?`)
        .get(to, from, cap) as { n: number }).n;
      const capped = over("bank_accounts", "player_id") + over("user_bankbooks", "user_id");
      this.db.prepare(`INSERT INTO bank_accounts (player_id, shop_id, balance) SELECT player_id, ?, MIN(balance, ?) FROM bank_accounts WHERE shop_id = ?
        ON CONFLICT(player_id, shop_id) DO UPDATE SET balance = MIN(balance + excluded.balance, ?)`).run(to, cap, from, cap);
      this.db.prepare("DELETE FROM bank_accounts WHERE shop_id = ?").run(from);
      this.db.prepare(`INSERT INTO user_bankbooks (user_id, shop_id, balance) SELECT user_id, ?, MIN(balance, ?) FROM user_bankbooks WHERE shop_id = ?
        ON CONFLICT(user_id, shop_id) DO UPDATE SET balance = MIN(balance + excluded.balance, ?)`).run(to, cap, from, cap);
      this.db.prepare("DELETE FROM user_bankbooks WHERE shop_id = ?").run(from);
      return capped;
    })();
  }

  /**
   * SYS-gangs/shop-stocker-account-key: the bankbook of a user-id (the character slot, ADR-0024 §7), as get_bankbook_data keys it.
   * The slot's character's book when it has one; otherwise the book held for its next character (`user_bankbooks`). Missing reads 0.
   */
  getUserBook(userId: number, shopId: number): number {
    const row = this.playerIdOfUser(userId);
    if (row) return this.getBankBalance(row.id, shopId);
    const held = this.db.prepare("SELECT balance FROM user_bankbooks WHERE user_id = ? AND shop_id = ?").get(userId, shopId) as
      | { balance: number } | undefined;
    return held?.balance ?? 0;
  }

  setUserBook(userId: number, shopId: number, balance: number): void {
    const row = this.playerIdOfUser(userId);
    if (row) return this.setBankBalance(row.id, shopId, balance);
    if (!this.db.prepare("SELECT 1 FROM char_slots WHERE id = ?").get(userId)) return; // no such user-id any more (the account was erased)
    this.db.prepare(`INSERT INTO user_bankbooks (user_id, shop_id, balance) VALUES (?, ?, ?)
      ON CONFLICT (user_id, shop_id) DO UPDATE SET balance = excluded.balance`).run(userId, shopId, balance);
  }

  deleteBankAccounts(playerId: number): void {
    this.stmtDeleteBanks.run({ player_id: playerId });
  }

  /** The slot's character id, without the read barrier: a save never writes `id` or `user_id`. */
  private playerIdOfUser(userId: number): { id: number } | undefined {
    return this.db.prepare("SELECT id FROM players WHERE user_id = ?").get(userId) as { id: number } | undefined;
  }
}
