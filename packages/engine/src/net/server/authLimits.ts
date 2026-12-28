/**
 * Sign-in throttles: failed-try counters and their lockouts, and the bound on password work in flight.
 * Moved verbatim from net/server.ts (SYS-platform-beta/engine-server-ts-split); state other parts use stays on GameServer
 * (`this.x` became `this.host.x`).
 */
import { limitKey as ipLimitKey } from "@lazarus/protocol/limitKey";
import { log } from "@lazarus/protocol/log";
import { deviceKeyMatches, deviceKeySecret } from "../../platform/deviceKey.js";
import type { Session } from "../session.js";
import type { GameServer } from "../server.js";

/** s302 (audit gap 5): the lockout names how long it lasts, in whole minutes. */
const tooManyFailures = (ms: number): string => {
  const min = Math.max(1, Math.ceil(ms / 60_000));
  return `Too many failed sign-in attempts. Try again in ${min} minute${min === 1 ? "" : "s"}.`;
};

/** The GameServer members AuthLimits reaches (state stays on GameServer). */
export type AuthLimitsHost = Pick<GameServer,
  | "accountFailures"
  | "accountLocked"
  | "authFailures"
  | "clock"
  | "limits"
  | "pairKey"
  | "passwords"
  | "playerDb"
  | "tokenFailures"
>;

export class AuthLimits {
  constructor(private readonly host: AuthLimitsHost) {}

  /** Password checks queued or running per address (`beginAuthWork`). */
  private pendingAuth = new Map<string, number>();

  /**
   * Failures are counted per address and per address+account, never per account alone: an account-wide lock would let
   * anyone lock a player out by failing their password on purpose.
   */
  /**
   * `accountWide` false (a recovery code, A2): the code is 16 characters of 30 (about 78 random bits), so guessing it from many addresses gets nowhere and
   * the owner on a new device must not be locked out of it; the per-address locks still apply.
   */
  authBlocked(session: Session, accountName: string, accountWide = true): boolean {
    return (
      this.host.authFailures.blocked(`ip:${ipLimitKey(session.ip)}`) ||
      this.host.authFailures.blocked(this.host.pairKey(session, accountName)) ||
      (accountWide && this.host.accountLocked(session, accountName))
    );
  }

  /**
   * SYS-platform-beta/auth-account-lockout-dos (A2, owner s462): the account-wide lock (wrong passwords from many addresses)
   * never holds a device that has signed in to the account (its device key) or a socket that passed the Turnstile challenge;
   * with Turnstile off it refuses everyone else, as before.
   */
  accountLocked(session: Session, accountName: string): boolean {
    if (!this.host.accountFailures.blocked(accountName.toLowerCase())) return false;
    return !session.challengePassed && !this.knownDevice(session, accountName);
  }

  /** The socket's device key is this account's (platform/deviceKey.ts). */
  private knownDevice(session: Session, accountName: string): boolean {
    if (!session.deviceKey || !this.host.playerDb) return false;
    const account = this.host.playerDb.findAccount(accountName.trim().slice(0, 20));
    return !!account && deviceKeyMatches(deviceKeySecret(this.host.playerDb), account, session.deviceKey);
  }

  /**
   * Admit one password hash/verify, or refuse it. Work is bounded per address and server-wide, and it is counted from
   * submission (not completion), so opening and closing sockets cannot pile up abandoned scrypt jobs.
   */
  beginAuthWork(session: Session): boolean {
    const mine = this.pendingAuth.get(ipLimitKey(session.ip)) ?? 0;
    if (mine >= this.host.limits.maxPendingAuthPerIp || this.host.passwords.queued() >= this.host.limits.maxAuthQueue) {
      log("warn", "auth_busy", { ip: session.ip, pendingForIp: mine, queued: this.host.passwords.queued() });
      session.sendError("The server is busy. Please try again in a moment.");
      return false;
    }
    this.pendingAuth.set(ipLimitKey(session.ip), mine + 1);
    session.authPending = true;
    return true;
  }

  endAuthWork(session: Session): void {
    session.authPending = false;
    const left = (this.pendingAuth.get(ipLimitKey(session.ip)) ?? 1) - 1;
    if (left <= 0) this.pendingAuth.delete(ipLimitKey(session.ip));
    else this.pendingAuth.set(ipLimitKey(session.ip), left);
  }

  pairKey(session: Session, accountName: string): string {
    return `ip:${ipLimitKey(session.ip)}|acct:${accountName.toLowerCase()}`;
  }

  /** A bad or expired session token: its own per-IP limit, never the password lockout (`maxTokenFailures`). */
  recordTokenFailure(session: Session, reason: string): void {
    this.host.tokenFailures.record(`ip:${ipLimitKey(session.ip)}`);
    log("warn", "auth_failed", { ip: session.ip, account: null, reason });
  }

  tokenBlocked(session: Session): boolean {
    return this.host.tokenFailures.blocked(`ip:${ipLimitKey(session.ip)}`);
  }

  /**
   * The lockout refusal with its time (audit gap 5): the latest opening among the locks that apply. `name` adds the
   * per-account locks (password paths); `token` adds the token lock; the address lock always applies.
   */
  lockedOut(session: Session, which: { name?: string; token?: boolean; accountWide?: boolean }): string {
    const ip = `ip:${ipLimitKey(session.ip)}`;
    const times = [this.host.authFailures.until(ip)];
    if (which.name !== undefined) {
      times.push(this.host.authFailures.until(this.host.pairKey(session, which.name)));
      if (which.accountWide !== false) times.push(this.host.accountFailures.until(which.name.toLowerCase()));
    }
    if (which.token) times.push(this.host.tokenFailures.until(ip));
    const until = Math.max(0, ...times.filter((t): t is number => t !== null));
    return tooManyFailures(until - this.host.clock.now());
  }

  recordAuthFailure(session: Session, accountName: string | null, reason: string): void {
    session.challengePassed = false; // a passed challenge covers one try
    this.host.authFailures.record(`ip:${ipLimitKey(session.ip)}`);
    if (accountName) {
      this.host.authFailures.record(this.host.pairKey(session, accountName));
      // Unknown names count too, so the account-wide refusal can't reveal which names exist.
      this.host.accountFailures.record(accountName.toLowerCase());
    }
    log("warn", "auth_failed", { ip: session.ip, account: accountName, reason });
  }
}
