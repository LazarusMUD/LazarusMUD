/**
 * Accounts (`accounts`, the slot records' kept fields in `char_slots`): sign-up, passwords, email, privacy, idle erase, deletion, the offline bank and the data export,
 * on PlayerDatabase's connection. Moved verbatim from data/database.ts (SYS-platform-beta/engine-database-ts-split);
 * PlayerDatabase keeps the same methods and hands them here.
 */
import type Database from "better-sqlite3";
import type { Clock } from "../../../util/rng.js";
import type { PlayerDatabase } from "../../database.js";
import type { PermanentSettings } from "../../../world/retainedExp.js";
import { canonicalEmail } from "../../../platform/emailCanonical.js";
import { EXPORT_ABOUT, type AccountRow, type AccountListRow, type PendingDeletion } from "../rows.js";
import { immediateTx } from "../tx.js";

export class AccountStore {
  private readonly stmtFindAccount: Database.Statement;
  private readonly stmtCreateAccount: Database.Statement;

  constructor(private readonly db: Database.Database, private readonly clock: Clock, private readonly host: PlayerDatabase) {
    this.stmtFindAccount = this.db.prepare(
      "SELECT * FROM accounts WHERE account_name = @account_name COLLATE NOCASE",
    );
    this.stmtCreateAccount = this.db.prepare(
      "INSERT INTO accounts (account_name, password) VALUES (@account_name, @password)",
    );
  }

  /** One IMMEDIATE transaction on PlayerDatabase's connection (data/db/tx.ts). */
  private tx<A extends unknown[], R>(fn: (...args: A) => R): (...args: A) => R {
    return immediateTx(this.db, fn);
  }

  findAccount(accountName: string): AccountRow | undefined {
    return this.stmtFindAccount.get({ account_name: accountName }) as AccountRow | undefined;
  }

  /** `passwordHash` is the stored form (`platform/passwords.ts`), never the plaintext. */
  createAccount(accountName: string, passwordHash: string): AccountRow {
    const result = this.stmtCreateAccount.run({ account_name: accountName, password: passwordHash });
    return {
      id: Number(result.lastInsertRowid),
      account_name: accountName,
      password: passwordHash,
      created_at: this.clock.isoNow(),
    };
  }

  /**
   * Create the account and spend the invite in one transaction (SYS-platform-beta/invite-gate). Returns null when
   * the code is unknown or already used, or the name was taken meanwhile; nothing is written then.
   */
  createAccountWithInvite(accountName: string, passwordHash: string, inviteCode: string): AccountRow | null {
    return this.tx((): AccountRow | null => {
      if (this.findAccount(accountName)) return null;
      const invite = this.host.bans.findInvite(inviteCode);
      if (!invite || invite.used_by_account !== null || invite.used_at !== null) return null;
      const account = this.createAccount(accountName, passwordHash);
      this.db
        .prepare("UPDATE invites SET used_by_account = ?, used_at = ? WHERE code = ? AND used_at IS NULL")
        .run(account.id, this.clock.isoNow(), invite.code);
      return account;
    })();
  }

  /** A new password; `tempUntil` marks a sysop's temporary one (ISO expiry), and every other change clears the mark. */
  setAccountPassword(accountId: number, passwordHash: string, tempUntil: string | null = null): void {
    // A sign-in code ticket stands in for the old password: it dies with it (security review s409).
    this.db.prepare("DELETE FROM email_codes WHERE account_id = ?").run(accountId);
    this.storePasswordHash(accountId, passwordHash, tempUntil);
  }

  /** The same password in a new stored form (a sign-in's rehash): nothing that stands in for it dies. */
  /**
   * A stronger hash of the same password, written only while `oldHash` is still stored: a password change that landed while
   * the sign-in's hash ran must not be overwritten with the old password (s459 security review). True when written.
   */
  rehashAccountPassword(accountId: number, oldHash: string, passwordHash: string, tempUntil: string | null): boolean {
    return this.db.prepare("UPDATE accounts SET password = ?, temp_password_until = ? WHERE id = ? AND password = ?")
      .run(passwordHash, tempUntil, accountId, oldHash).changes > 0;
  }

  private storePasswordHash(accountId: number, passwordHash: string, tempUntil: string | null): void {
    this.db.prepare("UPDATE accounts SET password = ?, temp_password_until = ? WHERE id = ?").run(passwordHash, tempUntil, accountId);
  }

  setLastSignIn(accountId: number): void {
    // privacy-story: any sign-in keeps an idle account and cancels a warned erase
    this.db.prepare("UPDATE accounts SET last_sign_in_at = ?, idle_erase_at = NULL, idle_warned = 0 WHERE id = ?").run(this.clock.isoNow(), accountId);
  }

  setPrivacyAccepted(accountId: number, version: number): void {
    this.db.prepare("UPDATE accounts SET privacy_version = ?, privacy_accepted_at = ? WHERE id = ?").run(version, this.clock.isoNow(), accountId);
  }

  /**
   * Accounts the idle pass may warn and erase: a verified address, no deletion already scheduled, not banned (an erase would
   * free a banned name). `lastActive` is the last sign-in, else when the account was made.
   */
  idleCandidates(): { id: number; account_name: string; lastActive: string; idle_erase_at: string | null; idle_warned: number }[] {
    return this.db.prepare(
      `SELECT id, account_name, COALESCE(last_sign_in_at, created_at) AS lastActive, idle_erase_at, idle_warned FROM accounts
        WHERE email IS NOT NULL AND email_verified_at IS NOT NULL AND deleting_at IS NULL AND banned_at IS NULL AND is_bot = 0
        ORDER BY id`,
    ).all() as { id: number; account_name: string; lastActive: string; idle_erase_at: string | null; idle_warned: number }[];
  }

  setIdleWarned(accountId: number, eraseAt: string, warned: number): void {
    this.db.prepare("UPDATE accounts SET idle_erase_at = ?, idle_warned = ? WHERE id = ?").run(eraseAt, warned, accountId);
  }

  /** Clear warned erases: every one (`all`), else those no longer warnable (no verified address, banned, deletion scheduled). */
  clearIdleErases(all: boolean): number {
    return this.db.prepare(
      `UPDATE accounts SET idle_erase_at = NULL, idle_warned = 0 WHERE idle_erase_at IS NOT NULL
        ${all ? "" : "AND (email IS NULL OR email_verified_at IS NULL OR deleting_at IS NOT NULL OR banned_at IS NOT NULL)"}`,
    ).run().changes;
  }

  /** Accounts that accepted `version` of the privacy notice, of all accounts. */
  privacyCounts(version: number): { accounts: number; accepted: number } {
    return this.db.prepare(
      `SELECT COUNT(*) AS accounts, COALESCE(SUM(CASE WHEN privacy_version >= ? THEN 1 ELSE 0 END), 0) AS accepted FROM accounts
        WHERE is_bot = 0`, // a bot account never reads the notice (ADR-0031 d5)
    ).get(version) as { accounts: number; accepted: number };
  }

  /** The console card: warned erases (soonest first), and idle accounts the pass cannot warn (no verified address). */
  idleReport(cutoffIso: string): { warned: { account_name: string; idle_erase_at: string; idle_warned: number }[]; unwarnable: number } {
    const warned = this.db.prepare(
      "SELECT account_name, idle_erase_at, idle_warned FROM accounts WHERE idle_erase_at IS NOT NULL ORDER BY idle_erase_at",
    ).all() as { account_name: string; idle_erase_at: string; idle_warned: number }[];
    const unwarnable = (this.db.prepare(
      `SELECT COUNT(*) AS n FROM accounts WHERE (email IS NULL OR email_verified_at IS NULL) AND deleting_at IS NULL
        AND is_bot = 0 AND COALESCE(last_sign_in_at, created_at) <= ?`, // a bot never signs in and is never idle-erased
    ).get(cutoffIso) as { n: number }).n;
    return { warned, unwarnable };
  }

  /**
   * "Download my data": everything kept about the account, without secrets (password, recovery code, token and link hashes).
   * Sign-in addresses are the last LOGIN_HISTORY_DAYS days, as kept.
   */
  exportAccount(accountId: number): Record<string, unknown> | undefined {
    this.host.flushSaves(); // SYS-platform-beta/save-writer-background: read barrier
    const one = <T>(sql: string, ...args: unknown[]) => this.db.prepare(sql).get(...args) as T | undefined;
    const all = (sql: string, ...args: unknown[]) => this.db.prepare(sql).all(...args) as Record<string, unknown>[];
    const account = one<Record<string, unknown>>(
      `SELECT account_name, created_at, last_sign_in_at, email, email_verified_at, email_notices, banned_at, ban_until,
              deleting_at, privacy_version, privacy_accepted_at, idle_erase_at, temp_password_until IS NOT NULL AS temporaryPassword,
              recovery_hash IS NOT NULL AS hasRecoveryCode
         FROM accounts WHERE id = ?`, accountId);
    if (!account) return undefined;
    const json = (rows: Record<string, unknown>[]) => rows.map((r) => {
      try {
        return { ...r, value: JSON.parse(String(r.value)) };
      } catch {
        return r;
      }
    });
    const characters = all(
      `SELECT c.slot, c.kept_exp_billions, c.kept_exp_remainder, c.kept_evil, c.permanent_settings, p.* FROM char_slots c
         LEFT JOIN players p ON p.user_id = c.id WHERE c.account_id = ? ORDER BY c.slot`, accountId,
    ).map((c) => {
      const out: Record<string, unknown> = { ...c };
      delete out.suicide_password; // a hash: a secret, like the account password
      if (c.id != null) {
        out.bank = all("SELECT * FROM bank_accounts WHERE player_id = ?", c.id);
        out.settings = json(all("SELECT part, value, updated_at FROM character_settings WHERE player_id = ?", c.id));
        const visited = this.host.loadVisited(c.id as number);
        if (visited.size) out.visitedRooms = visited.rooms(); // { map: [room, ...] }
        out.deaths = all("SELECT at, room_name, cause, level FROM player_deaths WHERE player_id = ? ORDER BY id", c.id);
      }
      return out;
    });
    return {
      // privacy-export-field-names (owner s431 picked A): the raw names stay, with a plain note first
      about: EXPORT_ABOUT,
      exportedAt: this.clock.isoNow(),
      account,
      characters,
      accountSettings: json(all("SELECT part, value, updated_at FROM account_settings WHERE account_id = ?", accountId)),
      devices: all("SELECT device_label, device_created_at, last_used_at FROM session_tokens WHERE account_id = ? ORDER BY last_used_at", accountId),
      // account-stay-signed-in: "Keep me signed in" devices (the token itself is never stored, only its hash, which stays out)
      keptSignIns: all("SELECT device_label, device_created_at, last_used_at, idle_until, cap_at FROM device_logins WHERE account_id = ? ORDER BY last_used_at", accountId),
      signIns: all("SELECT ip, device, at FROM login_history WHERE account_id = ? ORDER BY at", accountId),
      // the sysop's private `note` and a report's server snapshot (other players' names and chat) stay out: privacy-export-scope
      requests: all(
        `SELECT id, kind, text, contact, created_at, status, closed_at, reply, forwarded_url FROM player_requests
          WHERE account_id = ? ORDER BY id`, accountId),
      bugReports: all(
        `SELECT id, created_at, player_name, text, closed_at, reply, forwarded_url FROM bug_reports WHERE account_id = ? ORDER BY id`,
        accountId),
      mail: all("SELECT kind, to_addr, state, created_at FROM mail_outbox WHERE account_id = ? ORDER BY id", accountId),
      // SYS-platform-beta/chat-ignore-player, chat-mute-account: the names the player picked; a mute without the sysop's reason, as a ban
      ignoredPlayers: all("SELECT name, created_at FROM chat_ignores WHERE account_id = ? ORDER BY name", accountId),
      mute: one("SELECT muted_at, until FROM account_mutes WHERE account_id = ?", accountId) ?? null,
      // email-code-privacy-notice (s410): an address waiting for its code (a change, or a sign-in that needs one); no hashes
      pendingEmail: all("SELECT purpose, email, created_at, expires_at FROM email_codes WHERE account_id = ? ORDER BY id", accountId),
    };
  }

  setRecoveryHash(accountId: number, hash: string | null): void {
    this.db.prepare("UPDATE accounts SET recovery_hash = ? WHERE id = ?").run(hash, accountId);
  }

  setDeletingAt(accountId: number, iso: string | null): void {
    // a new or cancelled deletion starts with a clean erase record (deletion-cleanup)
    this.db.prepare("UPDATE accounts SET deleting_at = ?, erase_failures = 0, erase_error = '' WHERE id = ?").run(iso, accountId);
  }

  /** deletion-cleanup (audit gap 18): one more failed erase of this account, with why. */
  noteEraseFailure(accountId: number, error: string): void {
    this.db.prepare("UPDATE accounts SET erase_failures = erase_failures + 1, erase_error = ? WHERE id = ?").run(error.slice(0, 300), accountId);
  }

  /** deletion-cleanup (audit gap 19): issues of erased accounts still to close and scrub on GitHub. */
  listErasedIssues(): { id: number; url: string; created_at: string }[] {
    return this.db.prepare("SELECT * FROM erased_issues ORDER BY id").all() as { id: number; url: string; created_at: string }[];
  }

  deleteErasedIssue(id: number): void {
    this.db.prepare("DELETE FROM erased_issues WHERE id = ?").run(id);
  }

  /** Accounts in their deletion grace, soonest first; `dueBy` keeps only those whose time has come. */
  pendingDeletions(dueBy?: string): PendingDeletion[] {
    return this.db
      .prepare(
        `SELECT id, account_name, deleting_at, erase_failures, erase_error FROM accounts WHERE deleting_at IS NOT NULL ${dueBy ? "AND deleting_at <= ?" : ""}
         ORDER BY deleting_at`,
      )
      .all(...(dueBy ? [dueBy] : [])) as PendingDeletion[];
  }

  /** SYS-platform-beta/offline-play: an account's banked offline seconds (0 for no such account). */
  offlineBank(accountId: number): number {
    const r = this.db.prepare("SELECT offline_bank_sec AS s FROM accounts WHERE id = ?").get(accountId) as { s: number } | undefined;
    return r?.s ?? 0;
  }

  /** Adds `seconds` (negative spends) to an account's offline bank, kept within 0..capSec; returns the new balance. */
  addOfflineBank(accountId: number, seconds: number, capSec: number): number {
    this.db.prepare("UPDATE accounts SET offline_bank_sec = MAX(0, MIN(?, offline_bank_sec + ?)) WHERE id = ?").run(capSec, Math.trunc(seconds), accountId);
    return this.offlineBank(accountId);
  }

  /**
   * The minute's offline earning for every online account in one transaction (s446: one autocommit per account cost ~2.5 ms of
   * disk sync each on the VPS, 230-300 ms a minute at 96 players). Same end state as `addOfflineBank` per account.
   */
  addOfflineBankMany(accountIds: Iterable<number>, seconds: number, capSec: number): void {
    const stmt = this.db.prepare("UPDATE accounts SET offline_bank_sec = MAX(0, MIN(?, offline_bank_sec + ?)) WHERE id = ?");
    const sec = Math.trunc(seconds);
    this.tx(() => {
      for (const id of accountIds) stmt.run(capSec, sec, id);
    })();
  }

  /**
   * Erase an account and everything tied to it (SYS-platform-beta/privacy): characters and their bank rows, session
   * tokens, the bug reports it filed, then the account row. A spent invite stays but is unlinked (`ON DELETE SET
   * NULL`). One transaction. Returns whether the account existed.
   */
  deleteAccountCompletely(accountId: number): boolean {
    this.host.flushSaves(); // SYS-platform-beta/save-writer-background: read barrier
    return this.tx(() => {
      this.host.deletePlayersOfAccount(accountId);
      this.db.prepare("DELETE FROM session_tokens WHERE account_id = ?").run(accountId);
      this.host.sessions.deleteDeviceLoginsWhere("account_id = ?", [accountId]);
      this.db.prepare("DELETE FROM email_tokens WHERE account_id = ?").run(accountId);
      this.db.prepare("DELETE FROM email_codes WHERE account_id = ?").run(accountId);
      // audit gap 19: their forwarded GitHub issues outlive the rows; the forward pass closes and scrubs them
      this.db.prepare(
        `INSERT OR IGNORE INTO erased_issues (url, created_at)
         SELECT forwarded_url, ? FROM bug_reports WHERE account_id = ? AND forwarded_url IS NOT NULL AND forwarded_url <> ''
         UNION SELECT forwarded_url, ? FROM player_requests WHERE account_id = ? AND forwarded_url IS NOT NULL AND forwarded_url <> ''`,
      ).run(this.clock.isoNow(), accountId, this.clock.isoNow(), accountId);
      this.db.prepare("DELETE FROM bug_reports WHERE account_id = ?").run(accountId);
      this.db.prepare("DELETE FROM player_requests WHERE account_id = ?").run(accountId);
      this.db.prepare("DELETE FROM notice_sends WHERE account_id = ?").run(accountId);
      // privacy-delete-everything-test: waiting or failed mail goes in the same step (every erase path, not only the self-serve one)
      this.db.prepare("DELETE FROM mail_outbox WHERE account_id = ?").run(accountId);
      this.db.prepare("DELETE FROM char_slots WHERE account_id = ?").run(accountId);
      this.db.prepare("DELETE FROM bots WHERE account_id = ?").run(accountId);
      return this.db.prepare("DELETE FROM accounts WHERE id = ?").run(accountId).changes > 0;
    })();
  }

  /** The slot's kept-exp record (world/retainedExp.ts), or undefined when it has none. */
  keptExp(userId: number): { billions: number; remainder: number } | undefined {
    const r = this.db.prepare("SELECT kept_exp_billions AS b, kept_exp_remainder AS r FROM char_slots WHERE id = ?").get(userId) as
      | { b: number | null; r: number | null }
      | undefined;
    return r && r.b !== null && r.r !== null ? { billions: r.b, remainder: r.r } : undefined;
  }

  setKeptExp(userId: number, pair: { billions: number; remainder: number } | null): void {
    this.db.prepare("UPDATE char_slots SET kept_exp_billions = ?, kept_exp_remainder = ? WHERE id = ?")
      .run(pair?.billions ?? null, pair?.remainder ?? null, userId);
  }

  /** The slot's permanent-info settings (world/retainedExp.ts), or undefined when it has none. */
  permanentSettings(userId: number): PermanentSettings | undefined {
    const r = this.db.prepare("SELECT permanent_settings AS s FROM char_slots WHERE id = ?").get(userId) as { s: string | null } | undefined;
    return r?.s ? (JSON.parse(r.s) as PermanentSettings) : undefined;
  }

  setPermanentSettings(userId: number, settings: PermanentSettings | null): void {
    this.db.prepare("UPDATE char_slots SET permanent_settings = ? WHERE id = ?").run(settings ? JSON.stringify(settings) : null, userId);
  }

  /** The slot's kept evil points (world/retainedExp.ts), or undefined when it has no record. */
  keptEvil(userId: number): number | undefined {
    const r = this.db.prepare("SELECT kept_evil AS e FROM char_slots WHERE id = ?").get(userId) as { e: number | null } | undefined;
    return r && r.e !== null ? r.e : undefined;
  }

  setKeptEvil(userId: number, evil: number | null): void {
    this.db.prepare("UPDATE char_slots SET kept_evil = ? WHERE id = ?").run(evil, userId);
  }

  /** Set (or clear) the account's address. A new address is unverified and not opted in to notices; its old links die. */
  setAccountEmail(accountId: number, email: string | null): void {
    this.tx(() => {
      this.db.prepare("UPDATE accounts SET email = ?, email_verified_at = NULL, email_notices = 0 WHERE id = ?").run(email, accountId);
      this.db.prepare("DELETE FROM email_tokens WHERE account_id = ?").run(accountId);
    })();
  }

  markEmailVerified(accountId: number): void {
    this.db.prepare("UPDATE accounts SET email_verified_at = ? WHERE id = ?").run(this.clock.isoNow(), accountId);
  }

  setEmailNotices(accountId: number, on: boolean): void {
    this.db.prepare("UPDATE accounts SET email_notices = ? WHERE id = ?").run(on ? 1 : 0, accountId);
  }

  /** Accounts whose VERIFIED address is this one (addresses are not unique across accounts). */
  accountsByVerifiedEmail(email: string): AccountRow[] {
    return this.db.prepare("SELECT * FROM accounts WHERE email = ? AND email_verified_at IS NOT NULL AND is_bot = 0 ORDER BY id")
      .all(email) as AccountRow[];
  }

  /** one-account-per-email: another account (not `accountId`) has this address confirmed. */
  emailConfirmedElsewhere(email: string, accountId: number | null): boolean {
    // Compared canonically (platform/emailCanonical.ts) on both sides, so `you+1@x` and `y.o.u@gmail.com` match the address
    // already on file and rows stored before the rule need no backfill. A SQL function over the accounts table, not a stored
    // column: every writer of `email` is covered with nothing to keep in step, and the table is one row per player, small.
    return !!this.db.prepare("SELECT 1 FROM accounts WHERE canon_email(email) = ? AND email_verified_at IS NOT NULL AND id <> ? LIMIT 1")
      .get(canonicalEmail(email), accountId ?? -1);
  }

  /**
   * Confirmed addresses on two or more accounts, with the account names (oldest account first). Grouped by the canonical
   * address, as the one-account-per-email rule compares (`+tag` and Gmail-dot aliases are one address); `email` is the
   * oldest account's address as typed.
   */
  sharedVerifiedEmails(): { email: string; accounts: string[] }[] {
    const rows = this.db.prepare(
      `SELECT email, account_name FROM accounts WHERE email IS NOT NULL AND email_verified_at IS NOT NULL ORDER BY id`,
    ).all() as { email: string; account_name: string }[];
    const out = new Map<string, { email: string; accounts: string[] }>();
    for (const r of rows) {
      const key = canonicalEmail(r.email);
      const group = out.get(key);
      if (group) group.accounts.push(r.account_name);
      else out.set(key, { email: r.email, accounts: [r.account_name] });
    }
    return [...out.values()].filter((g) => g.accounts.length > 1).sort((a, b) => (a.email < b.email ? -1 : a.email > b.email ? 1 : 0));
  }

  findAccountById(accountId: number): AccountRow | undefined {
    return this.db.prepare("SELECT * FROM accounts WHERE id = ?").get(accountId) as AccountRow | undefined;
  }

  emailCounts(): { withAddress: number; verified: number; optedIn: number } {
    return this.db.prepare(
      `SELECT COUNT(email) AS withAddress, COUNT(email_verified_at) AS verified,
              COALESCE(SUM(CASE WHEN email_verified_at IS NOT NULL AND email_notices = 1 THEN 1 ELSE 0 END), 0) AS optedIn
         FROM accounts WHERE email IS NOT NULL`,
    ).get() as { withAddress: number; verified: number; optedIn: number };
  }

  /**
   * A sign-up's right code: the account, its spent invite (if any) and its confirmed address in one transaction. Null when
   * the name was taken or the invite spent meanwhile; nothing is written then.
   */
  createAccountConfirmed(name: string, passwordHash: string, invite: string | null, email: string | null): AccountRow | null {
    return this.tx((): AccountRow | null => {
      const account = invite ? this.createAccountWithInvite(name, passwordHash, invite) : this.findAccount(name) ? null : this.createAccount(name, passwordHash);
      if (!account) return null;
      if (email) this.db.prepare("UPDATE accounts SET email = ?, email_verified_at = ? WHERE id = ?").run(email, this.clock.isoNow(), account.id);
      return account;
    })();
  }

  /**
   * A confirmed address in place of the old one (a change, or a sign-in's code). The notices choice is the account's and
   * stays; links made for another address die.
   */
  setConfirmedEmail(accountId: number, email: string): void {
    this.tx(() => {
      this.db.prepare("UPDATE accounts SET email = ?, email_verified_at = ? WHERE id = ?").run(email, this.clock.isoNow(), accountId);
      this.db.prepare("DELETE FROM email_tokens WHERE account_id = ? AND email <> ?").run(accountId, email);
    })();
  }

  accountName(accountId: number): string | undefined {
    return (this.db.prepare("SELECT account_name FROM accounts WHERE id = ?").get(accountId) as { account_name: string } | undefined)?.account_name;
  }

  /** SYS-platform-beta/admin-console: every account with its character, if any; `query` matches account or character name. */
  /** The accounts people hold, with their character. Bot accounts (ADR-0031) are left out unless `withBots`: they have their own list. */
  listAccounts(query = "", withBots = false): AccountListRow[] {
    this.host.flushSaves(); // SYS-platform-beta/save-writer-background: read barrier
    this.host.bans.liftExpiredBans();
    const like = `%${query.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
    return this.db.prepare(
      `SELECT a.id, a.account_name, a.created_at, a.banned_at, a.ban_reason, a.ban_until, a.deleting_at,
              p.name AS player_name, p.level, p.class_id, p.race_id, p.xp, p.no_topten, p.immortal, p.updated_at AS last_saved,
              a.email, a.email_verified_at
         FROM accounts a LEFT JOIN players p ON p.account_id = a.id
        WHERE (? = '' OR a.account_name LIKE ? ESCAPE '\\' OR p.name LIKE ? ESCAPE '\\') AND (? = 1 OR a.is_bot = 0)
        ORDER BY a.account_name COLLATE NOCASE`,
    ).all(query, like, like, withBots ? 1 : 0) as AccountListRow[];
  }

  allAccountIds(): number[] {
    return (this.db.prepare("SELECT id FROM accounts ORDER BY id").all() as { id: number }[]).map((r) => r.id);
  }
}
