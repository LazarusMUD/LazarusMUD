/**
 * Email links and codes (`email_tokens`, `email_codes`), on PlayerDatabase's connection as
 * `db.emailCodes`. Moved verbatim from data/database.ts (SYS-platform-beta/split-server-and-database-files).
 */
import type Database from "better-sqlite3";
import type { EmailTokenRow, EmailCodeRow } from "../rows.js";
import { immediateTx } from "../tx.js";

export class EmailCodeStore {
  constructor(private readonly db: Database.Database) {}

  /** One IMMEDIATE transaction on PlayerDatabase's connection (data/db/tx.ts). */
  private tx<A extends unknown[], R>(fn: (...args: A) => R): (...args: A) => R {
    return immediateTx(this.db, fn);
  }

  /**
   * A fresh link keeps the one before it alive (s299: a player who asks twice and clicks the first mail is not told the
   * link died); anything older of the same purpose for the account goes. Using one kills its siblings (`useEmailToken`).
   */
  addEmailToken(hash: string, accountId: number, purpose: "verify" | "reset", email: string, expiresAt: number): void {
    this.tx(() => {
      this.db.prepare(
        `DELETE FROM email_tokens WHERE account_id = ? AND purpose = ? AND token_hash NOT IN (
           SELECT token_hash FROM email_tokens WHERE account_id = ? AND purpose = ? AND used_at IS NULL ORDER BY expires_at DESC LIMIT 1)`,
      ).run(accountId, purpose, accountId, purpose);
      this.db.prepare("INSERT INTO email_tokens (token_hash, account_id, purpose, email, expires_at) VALUES (?, ?, ?, ?, ?)")
        .run(hash, accountId, purpose, email, expiresAt);
    })();
  }

  findEmailToken(hash: string): EmailTokenRow | undefined {
    return this.db.prepare("SELECT * FROM email_tokens WHERE token_hash = ?").get(hash) as EmailTokenRow | undefined;
  }

  /** Single use: true only for the call that spends it. */
  useEmailToken(hash: string, now: number): boolean {
    return this.tx(() => {
      const row = this.db.prepare("SELECT account_id, purpose FROM email_tokens WHERE token_hash = ?").get(hash) as
        { account_id: number; purpose: string } | undefined;
      const used = this.db.prepare("UPDATE email_tokens SET used_at = ? WHERE token_hash = ? AND used_at IS NULL AND expires_at > ?")
        .run(now, hash, now).changes > 0;
      if (used && row) {
        this.db.prepare("DELETE FROM email_tokens WHERE account_id = ? AND purpose = ? AND token_hash <> ?").run(row.account_id, row.purpose, hash);
      }
      return used;
    })();
  }

  purgeEmailTokens(now: number): void {
    this.db.prepare("DELETE FROM email_tokens WHERE expires_at <= ? OR used_at IS NOT NULL").run(now);
  }

  /** A new pending code. A sign-in or change replaces the account's earlier one of the same purpose (a new code kills the old). */
  addEmailCode(row: Omit<EmailCodeRow, "id" | "attempts">): EmailCodeRow {
    return this.tx((): EmailCodeRow => {
      if (row.account_id !== null) {
        this.db.prepare("DELETE FROM email_codes WHERE account_id = ? AND purpose = ?").run(row.account_id, row.purpose);
      }
      const r = this.db.prepare(
        `INSERT INTO email_codes (purpose, ticket_hash, account_id, email, code_hash, code_salt, created_at, code_expires_at,
           expires_at, name, password, invite, privacy_version, notices, ip)
         VALUES (@purpose, @ticket_hash, @account_id, @email, @code_hash, @code_salt, @created_at, @code_expires_at,
           @expires_at, @name, @password, @invite, @privacy_version, @notices, @ip)`,
      ).run(row);
      return { ...row, id: Number(r.lastInsertRowid), attempts: 0 };
    })();
  }

  findEmailCode(ticketHash: string): EmailCodeRow | undefined {
    return this.db.prepare("SELECT * FROM email_codes WHERE ticket_hash = ?").get(ticketHash) as EmailCodeRow | undefined;
  }

  /** The account's live address change, if any. */
  pendingEmailChange(accountId: number, now: number): EmailCodeRow | undefined {
    return this.db.prepare("SELECT * FROM email_codes WHERE account_id = ? AND purpose = 'change' AND expires_at > ?")
      .get(accountId, now) as EmailCodeRow | undefined;
  }

  /** A new code on the same ticket: the old code dies, the tries start again. `email` may change (a sign-in's address). */
  rearmEmailCode(id: number, email: string | null, codeHash: string, codeSalt: string, codeExpiresAt: number): void {
    this.db.prepare("UPDATE email_codes SET email = ?, code_hash = ?, code_salt = ?, code_expires_at = ?, attempts = 0 WHERE id = ?")
      .run(email, codeHash, codeSalt, codeExpiresAt, id);
  }

  /** One more wrong try; returns the count. */
  failEmailCode(id: number): number {
    this.db.prepare("UPDATE email_codes SET attempts = attempts + 1 WHERE id = ?").run(id);
    return (this.db.prepare("SELECT attempts FROM email_codes WHERE id = ?").get(id) as { attempts: number } | undefined)?.attempts ?? 0;
  }

  /** Spend a code: true only for the one caller that deleted it (a double submit can't create twice). */
  useEmailCode(id: number): boolean {
    return this.db.prepare("DELETE FROM email_codes WHERE id = ?").run(id).changes === 1;
  }

  /** A live sign-up (other than `exceptId`) holds this name: names are unique case-insensitively, as accounts are. */
  nameHeldBySignup(name: string, now: number, exceptId = -1): boolean {
    return !!this.db.prepare(
      "SELECT 1 FROM email_codes WHERE purpose = 'signup' AND name = ? COLLATE NOCASE AND expires_at > ? AND id <> ? LIMIT 1",
    ).get(name, now, exceptId);
  }

  purgeEmailCodes(now: number): void {
    this.db.prepare("DELETE FROM email_codes WHERE expires_at <= ?").run(now);
  }
}
