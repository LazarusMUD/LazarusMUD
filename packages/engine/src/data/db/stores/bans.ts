/**
 * Invites, account and address bans, and the sign-in history (`invites`, `ip_bans`, `login_history`, accounts' ban columns), on PlayerDatabase's connection as
 * `db.bans`. Moved verbatim from data/database.ts (SYS-platform-beta/split-server-and-database-files).
 */
import type Database from "better-sqlite3";
import type { Clock } from "../../../util/rng.js";
import { canonicalIp } from "@lazarus/protocol/ipMask";
import { metrics } from "@lazarus/protocol/metrics";
import { LOGIN_HISTORY_DAYS, type BanFacts, type InviteRow } from "../rows.js";

export class BanStore {
  constructor(private readonly db: Database.Database, private readonly clock: Clock) {}

  addInvite(code: string, note = ""): void {
    this.db.prepare("INSERT INTO invites (code, note) VALUES (?, ?)").run(code, note);
  }

  findInvite(code: string): InviteRow | undefined {
    return this.db.prepare("SELECT * FROM invites WHERE code = ?").get(code) as InviteRow | undefined;
  }

  listInvites(): InviteRow[] {
    return this.db.prepare(
      "SELECT i.*, a.account_name AS used_by_name FROM invites i LEFT JOIN accounts a ON a.id = i.used_by_account ORDER BY i.created_at, i.code",
    ).all() as InviteRow[];
  }

  revokeInvite(code: string): boolean {
    return this.db.prepare("DELETE FROM invites WHERE code = ? AND used_at IS NULL").run(code).changes > 0;
  }

  /** `until` (ISO) makes it a timed ban (audit gap 6); null bans until lifted. A null reason lifts it. */
  setAccountBan(accountId: number, reason: string | null, until: string | null = null, showReason = false): void {
    if (reason === null) this.db.prepare("UPDATE accounts SET banned_at = NULL, ban_reason = '', ban_until = NULL, ban_show_reason = 0 WHERE id = ?").run(accountId);
    else this.db.prepare("UPDATE accounts SET banned_at = ?, ban_reason = ?, ban_until = ?, ban_show_reason = ? WHERE id = ?")
      .run(this.clock.isoNow(), reason, until, showReason ? 1 : 0, accountId);
  }

  /** The account's live ban (after lifting expired ones), else undefined (audit gap 15: the player's ban text). */
  accountBan(accountId: number): BanFacts | undefined {
    this.liftExpiredBans();
    const r = this.db.prepare("SELECT banned_at, ban_reason, ban_until, ban_show_reason FROM accounts WHERE id = ?").get(accountId) as
      { banned_at: string | null; ban_reason: string | null; ban_until: string | null; ban_show_reason: number } | undefined;
    return r?.banned_at ? { reason: r.ban_reason ?? "", until: r.ban_until, showReason: r.ban_show_reason === 1 } : undefined;
  }

  /** The address's live ban (either spelling), else undefined. */
  ipBan(ip: string): BanFacts | undefined {
    this.liftExpiredBans();
    const r = this.db.prepare("SELECT reason, expires_at, show_reason FROM ip_bans WHERE ip IN (?, ?)").get(ip, canonicalIp(ip) ?? ip) as
      { reason: string; expires_at: string | null; show_reason: number } | undefined;
    return r ? { reason: r.reason, until: r.expires_at, showReason: r.show_reason === 1 } : undefined;
  }

  /**
   * s306 (audit gaps 6, 16): a timed account or address ban whose end has passed is lifted (the row cleared, as an
   * unban). Every ban read runs this first, so an expired ban never refuses a sign-in or shows in the console.
   */
  liftExpiredBans(): void {
    const now = this.clock.isoNow();
    this.db.prepare("UPDATE accounts SET banned_at = NULL, ban_reason = '', ban_until = NULL WHERE ban_until IS NOT NULL AND ban_until <= ?").run(now);
    this.db.prepare("DELETE FROM ip_bans WHERE expires_at IS NOT NULL AND expires_at <= ?").run(now);
  }

  /** One sign-in (with its short device name, never the user agent); anything older than LOGIN_HISTORY_DAYS goes in the same step. */
  recordLogin(accountId: number, ip: string, device: string | null = null): void {
    const cutoff = new Date(this.clock.now() - LOGIN_HISTORY_DAYS * 86_400_000).toISOString();
    this.db.prepare("DELETE FROM login_history WHERE at < ?").run(cutoff);
    this.db.prepare("INSERT INTO login_history (account_id, ip, at, device) VALUES (?, ?, ?, ?)").run(accountId, ip, this.clock.isoNow(), device);
    metrics.count("logins"); // SYS-platform-beta/metrics-collect
  }

  /** Purge past the retention window (boot); returns the rows removed. */
  purgeLoginHistory(): number {
    const cutoff = new Date(this.clock.now() - LOGIN_HISTORY_DAYS * 86_400_000).toISOString();
    return this.db.prepare("DELETE FROM login_history WHERE at < ?").run(cutoff).changes;
  }

  /** The account's recent sign-ins, newest first, each with the other accounts seen on the same address in the window. */
  loginHistory(accountId: number, limit = 20): { id: number; at: string; ip: string; device: string | null; sharedWith: string[] }[] {
    const rows = this.db.prepare("SELECT id, at, ip, device FROM login_history WHERE account_id = ? ORDER BY at DESC, id DESC LIMIT ?")
      .all(accountId, limit) as { id: number; at: string; ip: string; device: string | null }[];
    const others = this.db.prepare(
      `SELECT DISTINCT a.account_name FROM login_history h JOIN accounts a ON a.id = h.account_id
        WHERE h.ip = ? AND h.account_id <> ? ORDER BY a.account_name`,
    );
    return rows.map((r) => ({ ...r, sharedWith: (others.all(r.ip, accountId) as { account_name: string }[]).map((o) => o.account_name) }));
  }

  /** The address is stored in its canonical spelling (ipMask.canonicalIp); `expiresAt` (ISO) makes it timed (gap 16). */
  addIpBan(ip: string, reason: string, expiresAt: string | null = null, showReason = false): void {
    this.db.prepare(
      `INSERT INTO ip_bans (ip, reason, created_at, expires_at, show_reason) VALUES (?, ?, ?, ?, ?)
         ON CONFLICT(ip) DO UPDATE SET reason = excluded.reason, expires_at = excluded.expires_at, show_reason = excluded.show_reason`,
    ).run(canonicalIp(ip) ?? ip, reason, this.clock.isoNow(), expiresAt, showReason ? 1 : 0);
  }

  /** The full address of one sign-in history row (a console bans by row id and never handles the address). */
  loginIp(loginId: number): string | undefined {
    return (this.db.prepare("SELECT ip FROM login_history WHERE id = ?").get(loginId) as { ip: string } | undefined)?.ip;
  }

  /** The accounts seen signing in from `ip` (either spelling) within the history window: who an address ban affects. */
  accountsSeenOnIp(ip: string): string[] {
    const c = canonicalIp(ip) ?? ip;
    return (this.db.prepare(
      `SELECT DISTINCT a.account_name FROM login_history h JOIN accounts a ON a.id = h.account_id
        WHERE h.ip IN (?, ?, ?) ORDER BY a.account_name COLLATE NOCASE`,
    ).all(ip, c, `::ffff:${c}`) as { account_name: string }[]).map((r) => r.account_name);
  }

  removeIpBan(id: number): boolean {
    return this.db.prepare("DELETE FROM ip_bans WHERE id = ?").run(id).changes > 0;
  }

  listIpBans(): { id: number; ip: string; reason: string; created_at: string; expires_at: string | null; show_reason: number }[] {
    this.liftExpiredBans();
    return this.db.prepare("SELECT id, ip, reason, created_at, expires_at, show_reason FROM ip_bans ORDER BY id").all() as
      { id: number; ip: string; reason: string; created_at: string; expires_at: string | null; show_reason: number }[];
  }

  isIpBanned(ip: string): boolean {
    this.liftExpiredBans();
    return this.db.prepare("SELECT 1 FROM ip_bans WHERE ip IN (?, ?)").get(ip, canonicalIp(ip) ?? ip) !== undefined;
  }

  isAccountBanned(accountId: number): boolean {
    this.liftExpiredBans();
    const r = this.db.prepare("SELECT banned_at FROM accounts WHERE id = ?").get(accountId) as { banned_at: string | null } | undefined;
    return !!r?.banned_at;
  }
}
