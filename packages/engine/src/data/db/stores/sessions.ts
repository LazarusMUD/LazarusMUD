/**
 * Sign-in sessions and kept-device logins (`session_tokens`, `device_logins`, `session_revocations`), on PlayerDatabase's connection as
 * `db.sessions`. Moved verbatim from data/database.ts (SYS-platform-beta/split-server-and-database-files).
 */
import type Database from "better-sqlite3";
import type { Clock } from "../../../util/rng.js";
import type { TokenDevice, SessionTokenRow, DeviceLoginRow } from "../rows.js";
import { immediateTx } from "../tx.js";

export class SessionStore {
  constructor(private readonly db: Database.Database, private readonly clock: Clock) {}

  /** One IMMEDIATE transaction on PlayerDatabase's connection (data/db/tx.ts). */
  private tx<A extends unknown[], R>(fn: (...args: A) => R): (...args: A) => R {
    return immediateTx(this.db, fn);
  }

  addSessionToken(tokenHash: string, accountId: number, expiresAt: number, device?: TokenDevice): void {
    const now = this.clock.isoNow();
    this.db
      .prepare(
        `INSERT INTO session_tokens (token_hash, account_id, expires_at, device_id, device_label, device_created_at, last_used_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(tokenHash, accountId, expiresAt, device?.id ?? null, device?.label ?? "", device?.createdAt ?? now, now);
  }

  /** A bot account's token is never found (ADR-0031 d5: a bot can't be signed into), though none is ever issued. */
  findSessionToken(tokenHash: string): SessionTokenRow | undefined {
    return this.db.prepare(
      "SELECT t.* FROM session_tokens t JOIN accounts a ON a.id = t.account_id WHERE t.token_hash = ? AND a.is_bot = 0",
    ).get(tokenHash) as SessionTokenRow | undefined;
  }

  /** The account's live tokens, newest use first (the Account tab's devices). */
  listSessionTokens(accountId: number, now: number): SessionTokenRow[] {
    return this.db
      .prepare("SELECT * FROM session_tokens WHERE account_id = ? AND expires_at > ? ORDER BY last_used_at DESC, created_at DESC")
      .all(accountId, now) as SessionTokenRow[];
  }

  /**
   * One token per remembered device (its newest speaks for it); a token from before devices counts as its own. A kept sign-in
   * (account-stay-signed-in) lists its device too while no tab token is live, so it can still be signed out from elsewhere.
   */
  listDevices(accountId: number, now: number): SessionTokenRow[] {
    const devices = new Map(this.listSessionTokens(accountId, now).map((t) => [t.device_id ?? t.token_hash, t]));
    for (const k of this.listDeviceLogins(accountId, now)) {
      if (devices.has(k.device_id)) continue;
      devices.set(k.device_id, {
        token_hash: `kept:${k.chain_id}`, account_id: k.account_id, expires_at: Math.min(k.idle_until, k.cap_at),
        created_at: k.device_created_at, device_id: k.device_id, device_label: k.device_label,
        device_created_at: k.device_created_at, last_used_at: k.last_used_at,
      });
    }
    return [...devices.values()].sort((a, b) => (b.last_used_at ?? b.created_at).localeCompare(a.last_used_at ?? a.created_at));
  }

  addDeviceLogin(row: Omit<DeviceLoginRow, "last_used_at">): void {
    this.db.prepare(
      `INSERT INTO device_logins (token_hash, chain_id, account_id, device_id, device_label, device_created_at, idle_until, cap_at, last_used_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(row.token_hash, row.chain_id, row.account_id, row.device_id, row.device_label, row.device_created_at, row.idle_until, row.cap_at, this.clock.isoNow());
  }

  /** A bot account's kept sign-in is never found (ADR-0031 d5), like its tokens. */
  findDeviceLogin(tokenHash: string): DeviceLoginRow | undefined {
    return this.db.prepare(
      "SELECT d.* FROM device_logins d JOIN accounts a ON a.id = d.account_id WHERE d.token_hash = ? AND a.is_bot = 0",
    ).get(tokenHash) as DeviceLoginRow | undefined;
  }

  listDeviceLogins(accountId: number, now: number): DeviceLoginRow[] {
    return this.db.prepare("SELECT * FROM device_logins WHERE account_id = ? AND idle_until > ? AND cap_at > ? ORDER BY last_used_at DESC")
      .all(accountId, now, now) as DeviceLoginRow[];
  }

  /**
   * When each kept device's sign-in ends (epoch ms), by device id: the later end if it has more than one live chain.
   * `idle_until` already slides 30 days from the last use and is cut to `cap_at` on each use, so the end is the lesser of
   * the two (the cap alone at creation).
   */
  keptUntilByDevice(accountId: number, now: number): Map<string, number> {
    const out = new Map<string, number>();
    for (const k of this.listDeviceLogins(accountId, now)) {
      out.set(k.device_id, Math.max(out.get(k.device_id) ?? 0, Math.min(k.idle_until, k.cap_at)));
    }
    return out;
  }

  /** A rotated-out device token: when it was spent and its chain, until the chain's cap. */
  findSpentDeviceLogin(tokenHash: string): { chain_id: string; spent_at: number } | undefined {
    return this.db.prepare("SELECT chain_id, spent_at FROM device_login_spent WHERE token_hash = ?").get(tokenHash) as
      { chain_id: string; spent_at: number } | undefined;
  }

  /** One use: the old hash is spent and its successor takes the row's place, idle window renewed (capped). */
  rotateDeviceLogin(oldHash: string, newHash: string, idleUntil: number, now: number): void {
    this.tx(() => {
      const row = this.db.prepare("SELECT * FROM device_logins WHERE token_hash = ?").get(oldHash) as DeviceLoginRow | undefined;
      if (!row) return;
      this.db.prepare("INSERT OR REPLACE INTO device_login_spent (token_hash, chain_id, spent_at, expires_at) VALUES (?, ?, ?, ?)")
        .run(oldHash, row.chain_id, now, row.cap_at);
      this.db.prepare("UPDATE device_logins SET token_hash = ?, idle_until = ?, last_used_at = ? WHERE token_hash = ?")
        .run(newHash, Math.min(idleUntil, row.cap_at), this.clock.isoNow(), oldHash);
    })();
  }

  listDeviceLoginsOfChain(chainId: string): DeviceLoginRow[] {
    return this.db.prepare("SELECT * FROM device_logins WHERE chain_id = ?").all(chainId) as DeviceLoginRow[];
  }

  /** End one chain (sign-out on that device, a replayed token); returns how many rows went. */
  deleteDeviceLoginChain(chainId: string): number {
    return this.tx(() => {
      this.db.prepare("DELETE FROM device_login_spent WHERE chain_id = ?").run(chainId);
      return this.db.prepare("DELETE FROM device_logins WHERE chain_id = ?").run(chainId).changes;
    })();
  }

  /** Kept sign-ins end with the tokens they stand for. @internal also PlayerDatabase.deleteAccountCompletely */
  deleteDeviceLoginsWhere(where: string, params: unknown[]): void {
    const chains = this.db.prepare(`SELECT chain_id FROM device_logins WHERE ${where}`).all(...params) as { chain_id: string }[];
    for (const { chain_id } of chains) {
      this.db.prepare("DELETE FROM device_login_spent WHERE chain_id = ?").run(chain_id);
      this.db.prepare("DELETE FROM device_logins WHERE chain_id = ?").run(chain_id);
    }
  }

  touchSessionToken(tokenHash: string): void {
    this.db.prepare("UPDATE session_tokens SET last_used_at = ? WHERE token_hash = ?").run(this.clock.isoNow(), tokenHash);
  }

  /** Revoke every token of the account but `keepHash`, and every kept sign-in; returns how many tokens went. */
  deleteOtherSessions(accountId: number, keepHash: string, reason: string | null = null): number {
    return this.tx(() => {
      if (reason !== null) this.noteRevocations("account_id = ? AND token_hash <> ?", [accountId, keepHash], reason);
      // Every kept sign-in, the caller's device too: a device id can't say which browser holds which chain (security review
      // s523). The caller is handed a fresh grant instead (server.ts `keptRegrant`).
      this.deleteDeviceLoginsWhere("account_id = ?", [accountId]);
      return this.db.prepare("DELETE FROM session_tokens WHERE account_id = ? AND token_hash <> ?").run(accountId, keepHash).changes;
    })();
  }

  /** Audit gap 8: keep `reason` for each matching token until it would have expired. */
  private noteRevocations(where: string, params: unknown[], reason: string): void {
    this.db.prepare(
      `INSERT INTO session_revocations (token_hash, account_id, reason, expires_at)
         SELECT token_hash, account_id, ?, expires_at FROM session_tokens WHERE ${where}
         ON CONFLICT(token_hash) DO UPDATE SET reason = excluded.reason`,
    ).run(reason, ...params);
  }

  /** Why the token with this hash was revoked (a REVOKE_REASON key), when it was revoked with one and would still be live. */
  revocation(tokenHash: string): { accountId: number; reason: string } | undefined {
    const r = this.db.prepare("SELECT account_id, reason FROM session_revocations WHERE token_hash = ? AND expires_at > ?")
      .get(tokenHash, this.clock.now()) as { account_id: number; reason: string } | undefined;
    return r ? { accountId: r.account_id, reason: r.reason } : undefined;
  }

  /** Revoke one device's tokens (never `keepHash`); returns how many went. */
  deleteDeviceSessions(accountId: number, deviceId: string, keepHash: string, reason: string | null = null): number {
    return this.tx(() => {
      if (reason !== null) this.noteRevocations("account_id = ? AND device_id = ? AND token_hash <> ?", [accountId, deviceId, keepHash], reason);
      const kept = this.db.prepare("SELECT COUNT(*) AS n FROM device_logins WHERE account_id = ? AND device_id = ?").get(accountId, deviceId) as { n: number };
      this.deleteDeviceLoginsWhere("account_id = ? AND device_id = ?", [accountId, deviceId]);
      return kept.n + this.db
        .prepare("DELETE FROM session_tokens WHERE account_id = ? AND device_id = ? AND token_hash <> ?")
        .run(accountId, deviceId, keepHash).changes;
    })();
  }

  deleteSessionToken(tokenHash: string): void {
    this.db.prepare("DELETE FROM session_tokens WHERE token_hash = ?").run(tokenHash);
  }

  /** Revoke every session of an account (password reset, ban, wipe). */
  deleteAccountSessions(accountId: number, reason: string | null = null): number {
    return this.tx(() => {
      if (reason !== null) this.noteRevocations("account_id = ?", [accountId], reason);
      // email-code-signup: a sign-in ticket stands in for the password, and a pending change was started with it; both die
      // with the account's sign-ins (security review s409).
      this.db.prepare("DELETE FROM email_codes WHERE account_id = ?").run(accountId);
      this.deleteDeviceLoginsWhere("account_id = ?", [accountId]);
      return this.db.prepare("DELETE FROM session_tokens WHERE account_id = ?").run(accountId).changes;
    })();
  }

  purgeExpiredSessions(now: number): number {
    this.db.prepare("DELETE FROM session_revocations WHERE expires_at <= ?").run(now);
    this.db.prepare("DELETE FROM device_login_spent WHERE expires_at <= ?").run(now);
    this.db.prepare("DELETE FROM device_logins WHERE idle_until <= ? OR cap_at <= ?").run(now, now);
    return this.db.prepare("DELETE FROM session_tokens WHERE expires_at <= ?").run(now).changes;
  }
}
