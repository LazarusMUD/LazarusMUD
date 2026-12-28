/**
 * Who an account ignores and which accounts the sysop has muted (`chat_ignores`, `account_mutes`), on PlayerDatabase's connection as
 * `db.chatRules`. SYS-platform-beta/chat-ignore-player, SYS-platform-beta/chat-mute-account.
 */
import type Database from "better-sqlite3";
import type { Clock } from "../../../util/rng.js";
import type { BanFacts } from "../rows.js";

export class ChatRuleStore {
  constructor(private readonly db: Database.Database, private readonly clock: Clock) {}

  /** The names the player ignored, as they picked them, A to Z. Two names may belong to one account; the player is never told so. */
  ignoredNames(accountId: number): string[] {
    return (this.db.prepare("SELECT DISTINCT name FROM chat_ignores WHERE account_id = ? ORDER BY name COLLATE NOCASE").all(accountId) as { name: string }[])
      .map((r) => r.name);
  }

  ignoredAccounts(accountId: number): Set<number> {
    return new Set((this.db.prepare("SELECT ignored_account_id AS id FROM chat_ignores WHERE account_id = ?").all(accountId) as { id: number }[]).map((r) => r.id));
  }

  addIgnore(accountId: number, ignoredAccountId: number, name: string): void {
    this.db.prepare("INSERT OR IGNORE INTO chat_ignores (account_id, ignored_account_id, name, created_at) VALUES (?, ?, ?, ?)")
      .run(accountId, ignoredAccountId, name, this.clock.isoNow());
  }

  removeIgnore(accountId: number, name: string): boolean {
    return this.db.prepare("DELETE FROM chat_ignores WHERE account_id = ? AND name = ?").run(accountId, name).changes > 0;
  }

  /** The account whose saved character has this given name (the first word of the full name), with the name as saved. */
  accountOfCharacter(given: string): { accountId: number; name: string } | undefined {
    const r = this.db.prepare(
      `SELECT c.account_id, p.name FROM players p JOIN char_slots c ON c.id = p.user_id
        WHERE lower(substr(p.name || ' ', 1, instr(p.name || ' ', ' ') - 1)) = lower(?) ORDER BY p.id LIMIT 1`,
    ).get(given) as { account_id: number; name: string } | undefined;
    return r && { accountId: r.account_id, name: r.name };
  }

  /** `until` (ISO) makes it a timed mute; null mutes until lifted. */
  setMute(accountId: number, reason: string, until: string | null, showReason: boolean): void {
    this.db.prepare(
      `INSERT INTO account_mutes (account_id, muted_at, reason, until, show_reason) VALUES (?, ?, ?, ?, ?)
         ON CONFLICT(account_id) DO UPDATE SET muted_at = excluded.muted_at, reason = excluded.reason, until = excluded.until, show_reason = excluded.show_reason`,
    ).run(accountId, this.clock.isoNow(), reason, until, showReason ? 1 : 0);
  }

  liftMute(accountId: number): void {
    this.db.prepare("DELETE FROM account_mutes WHERE account_id = ?").run(accountId);
  }

  /** The account's mute while it holds; one whose end has passed is cleared first. */
  mute(accountId: number): (BanFacts & { at: string }) | undefined {
    return this.mutes().find((m) => m.accountId === accountId);
  }

  mutes(): (BanFacts & { accountId: number; account: string; at: string })[] {
    this.db.prepare("DELETE FROM account_mutes WHERE until IS NOT NULL AND until <= ?").run(this.clock.isoNow());
    return (this.db.prepare(
      `SELECT m.account_id, a.account_name, m.muted_at, m.reason, m.until, m.show_reason FROM account_mutes m
         JOIN accounts a ON a.id = m.account_id ORDER BY a.account_name COLLATE NOCASE`,
    ).all() as { account_id: number; account_name: string; muted_at: string; reason: string; until: string | null; show_reason: number }[])
      .map((r) => ({ accountId: r.account_id, account: r.account_name, at: r.muted_at, reason: r.reason, until: r.until, showReason: r.show_reason === 1 }));
  }
}
