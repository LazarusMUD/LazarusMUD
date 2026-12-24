/**
 * SYS-platform-beta/rate-limits: transport-level abuse limits. None of this is game behaviour: the DLL's own typing
 * limit (`_ADD_DELAYED_COMMAND`, warn at 9 pending / drop at 13, `net/session.ts`) still runs underneath and is what
 * a player normally meets. These limits sit far above it and only stop floods, password guessing and account spam.
 */
import type { Clock } from "./clock.js";

export interface RateLimitConfig {
  /** Max simultaneous sockets from one IP. */
  maxConnectionsPerIp: number;
  /** Largest accepted WebSocket frame, bytes (`ws` `maxPayload`). */
  maxPayloadBytes: number;
  /** Per-socket message bucket: sustained messages/second and burst size. Overflow closes the socket. */
  messagesPerSecond: number;
  messageBurst: number;
  /** Failed password checks (sign-in, invite, recovery code, a current or suicide password) per IP and per IP+account pair inside the window. */
  maxAuthFailures: number;
  authFailureWindowMs: number;
  /**
   * Bad or expired session tokens per IP inside the window (owner 2026-11-05, SYS-platform-beta/account-ui-residuals): a token
   * can't be guessed (256-bit), and a revoke leaves each of a household's other devices one refused resume, so these have
   * their own looser limit instead of spending the password lockout.
   */
  maxTokenFailures: number;
  tokenFailureWindowMs: number;
  /**
   * Failed password sign-ins one account may take from ALL addresses inside the window: the ceiling on distributed
   * guessing. Set well above the per-address limit so locking a player out takes many addresses; a token `resume`
   * is never blocked by it.
   */
  maxAccountFailures: number;
  accountFailureWindowMs: number;
  /** Password checks one address may have queued or running at once, and the server-wide queue cap. */
  maxPendingAuthPerIp: number;
  maxAuthQueue: number;
  /** auth-abuse-review A5: a socket that has not signed in (and is not mid sign-in) is closed after this long. */
  preAuthDeadlineMs: number;
  /** auth-abuse-review A5: unauthenticated sockets open at once, server-wide; one more is refused at connect. */
  maxPreAuthSockets: number;
  /** Accounts one IP may create inside the window. */
  maxCreatesPerIp: number;
  createWindowMs: number;
  /** Bug reports one account may file inside the window. */
  maxBugReports: number;
  bugReportWindowMs: number;
  /** SYS-platform-beta/email-pack: "forgot password" mails per IP and per address inside the window (a refusal looks like success). */
  maxForgotPerIp: number;
  /**
   * SYS-platform-beta/auth-mail-quota-by-address (A6): reset and code mails to one address, from all requesters together. Looser
   * than the per-requester cap, so one stranger cannot use up the owner's mails; it only bounds a flood from many networks.
   */
  maxForgotPerAddress: number;
  /** A6: reset and code mails to one address from one requester (its IPv4 address or IPv6 /64) inside the window. */
  maxMailsPerAddressPerIp: number;
  /** Verify mails one account may ask for (sign-up, set address, resend) inside the window. */
  maxVerifyMails: number;
  /** SYS-platform-beta/email-code-signup: code mails before sign-in (sign-up and sign-in steps) per IP inside the window. */
  maxCodeMailsPerIp: number;
  mailWindowMs: number;
}

export const DEFAULT_RATE_LIMITS: RateLimitConfig = {
  maxConnectionsPerIp: 8,
  maxPayloadBytes: 16 * 1024,
  messagesPerSecond: 20,
  messageBurst: 60,
  maxAuthFailures: 5,
  authFailureWindowMs: 15 * 60_000,
  maxTokenFailures: 30,
  tokenFailureWindowMs: 15 * 60_000,
  maxAccountFailures: 30,
  accountFailureWindowMs: 60 * 60_000,
  maxPendingAuthPerIp: 2,
  maxAuthQueue: 16,
  preAuthDeadlineMs: 60_000,
  maxPreAuthSockets: 512,
  maxCreatesPerIp: 3,
  createWindowMs: 60 * 60_000,
  maxBugReports: 10,
  bugReportWindowMs: 60 * 60_000,
  maxForgotPerIp: 5,
  maxForgotPerAddress: 10,
  maxMailsPerAddressPerIp: 3,
  maxVerifyMails: 5,
  maxCodeMailsPerIp: 10,
  mailWindowMs: 60 * 60_000,
};

/** Classic token bucket: `take()` is false once the burst is spent faster than the refill rate. */
export class TokenBucket {
  private tokens: number;
  private last: number;
  constructor(private readonly ratePerSec: number, private readonly burst: number, private readonly clock: Clock) {
    this.tokens = burst;
    this.last = clock.now();
  }

  take(): boolean {
    const now = this.clock.now();
    this.tokens = Math.min(this.burst, this.tokens + ((now - this.last) / 1000) * this.ratePerSec);
    this.last = now;
    if (this.tokens < 1) return false;
    this.tokens -= 1;
    return true;
  }
}

/** Counts events per key inside a sliding window; `blocked(key)` once `max` are recorded. Old keys are pruned. */
const PRUNE_FLOOR = 10_000;

export class WindowCounter {
  private events = new Map<string, number[]>();
  /** auth-review-uncovered (s467): the key count that triggers the next prune; doubles past a prune that kept most keys. */
  private pruneAt = PRUNE_FLOOR;
  constructor(private readonly max: number, private readonly windowMs: number, private readonly clock: Clock) {}

  private live(key: string): number[] {
    const cutoff = this.clock.now() - this.windowMs;
    const list = (this.events.get(key) ?? []).filter((t) => t > cutoff);
    if (list.length === 0) this.events.delete(key);
    else this.events.set(key, list);
    return list;
  }

  blocked(key: string): boolean {
    return this.live(key).length >= this.max;
  }

  record(key: string): void {
    const list = this.live(key);
    list.push(this.clock.now());
    this.events.set(key, list);
    // Amortized: with more than PRUNE_FLOOR keys all inside the window (many addresses or names failing at once), pruning on
    // every record cost O(keys) per failure; the next prune waits until the live count doubles.
    if (this.events.size > this.pruneAt) {
      this.prune();
      this.pruneAt = Math.max(PRUNE_FLOOR, this.events.size * 2);
    }
  }

  /** s302 (audit gap 5): when a blocked key opens again (epoch ms), or null when it is not blocked. */
  until(key: string): number | null {
    const list = this.live(key);
    return list.length >= this.max ? list[list.length - this.max] + this.windowMs : null;
  }

  /** Every key blocked now, with the time it opens again (the console's lockout list). */
  blockedKeys(): { key: string; until: number }[] {
    const out: { key: string; until: number }[] = [];
    for (const key of [...this.events.keys()]) {
      const until = this.until(key);
      if (until !== null) out.push({ key, until });
    }
    return out;
  }

  clear(key: string): void {
    this.events.delete(key);
  }

  private prune(): void {
    for (const key of [...this.events.keys()]) this.live(key);
  }
}
