/**
 * The mail outbox (`mail_outbox`), on PlayerDatabase's connection as
 * `db.outbox`. Moved verbatim from data/database.ts (SYS-platform-beta/split-server-and-database-files).
 */
import type Database from "better-sqlite3";
import type { OutboxRow } from "../rows.js";

export class OutboxStore {
  constructor(private readonly db: Database.Database) {}

  /** A mail about to be sent: state `sending`, one try under way. */
  addOutboxMail(r: { kind: string; to: string; accountId: number | null; message: string | null; expiresAt: number | null; now: number }): number {
    const res = this.db.prepare(
      "INSERT INTO mail_outbox (kind, to_addr, account_id, message, state, tries, created_at, last_try_at, expires_at) VALUES (?, ?, ?, ?, 'sending', 1, ?, ?, ?)",
    ).run(r.kind, r.to, r.accountId, r.message, r.now, r.now, r.expiresAt);
    return Number(res.lastInsertRowid);
  }

  getOutboxMail(id: number): OutboxRow | undefined {
    return this.db.prepare("SELECT * FROM mail_outbox WHERE id = ?").get(id) as OutboxRow | undefined;
  }

  /** Sent: the row goes (nothing about a delivered mail is kept). */
  deleteOutboxMail(id: number): boolean {
    return this.db.prepare("DELETE FROM mail_outbox WHERE id = ?").run(id).changes > 0;
  }

  /** A try failed: wait for `nextAt`, or give up (`nextAt` null), which also clears the message. */
  outboxMailFailed(id: number, error: string, nextAt: number | null): void {
    if (nextAt === null) {
      this.db.prepare("UPDATE mail_outbox SET state = 'failed', error = ?, next_at = NULL, message = NULL WHERE id = ?").run(error, id);
    } else {
      this.db.prepare("UPDATE mail_outbox SET state = 'retry', error = ?, next_at = ? WHERE id = ?").run(error, nextAt, id);
    }
  }

  /** Claim a due row for one more try (`retry` -> `sending`); false when another caller took it or it went. */
  claimOutboxMail(id: number, now: number): boolean {
    return this.db.prepare(
      "UPDATE mail_outbox SET state = 'sending', tries = tries + 1, last_try_at = ? WHERE id = ? AND state = 'retry'",
    ).run(now, id).changes > 0;
  }

  /** Rows due a retry, plus `sending` rows a crash left behind (no try settled within `staleMs`). */
  dueOutboxMail(now: number, staleMs: number): OutboxRow[] {
    this.db.prepare("UPDATE mail_outbox SET state = 'retry', next_at = ? WHERE state = 'sending' AND last_try_at <= ?").run(now, now - staleMs);
    return this.db.prepare("SELECT * FROM mail_outbox WHERE state = 'retry' AND next_at <= ? ORDER BY id").all(now) as OutboxRow[];
  }

  /** The console's "Mail problems": rows waiting for a retry or given up, newest first, with the account name. */
  outboxProblems(limit = 50): (OutboxRow & { account_name: string | null })[] {
    return this.db.prepare(
      `SELECT o.*, a.account_name FROM mail_outbox o LEFT JOIN accounts a ON a.id = o.account_id
       WHERE o.state IN ('retry', 'failed') ORDER BY o.created_at DESC, o.id DESC LIMIT ?`,
    ).all(limit) as (OutboxRow & { account_name: string | null })[];
  }

  /** The sysop's Retry now: a waiting row becomes due at once. False for a given-up row (its message is gone). */
  retryOutboxMailNow(id: number, now: number): boolean {
    return this.db.prepare("UPDATE mail_outbox SET next_at = ? WHERE id = ? AND state = 'retry'").run(now, id).changes > 0;
  }

  /** Given-up rows older than `before` (ms) go; an erased account's rows go at once (`forAccount`). */
  purgeOutbox(before: number, forAccount?: number): void {
    this.db.prepare("DELETE FROM mail_outbox WHERE state = 'failed' AND created_at < ?").run(before);
    if (forAccount !== undefined) this.db.prepare("DELETE FROM mail_outbox WHERE account_id = ?").run(forAccount);
  }
}
