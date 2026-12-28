/**
 * SYS-platform-beta/email-outbox (platform audit gap 3): every player and sysop mail goes through here. The first try is
 * made at once; a failed one is kept in `mail_outbox` and tried again on a widening schedule, and the console lists what
 * is waiting or gave up. Host plumbing, not game content (ADR-0021).
 *
 * Privacy: a delivered mail leaves no row. A verify/reset mail holds a live link, so its message is never written to the
 * DB (or any backup): it waits in memory, and a restart gives it up (the player asks for a new link). Any other row that
 * gives up loses its message;
 * the address, kind and error stay for the console until the sysop dismisses it or {@link OUTBOX_KEEP_MS} passes. An
 * erased account's rows go with it.
 */
import type { OutboxRow, PlayerDatabase } from "../data/database.js";
import type { Clock } from "../util/rng.js";
import { log } from "@lazarus/protocol/log";
import { maskEmail } from "./emailPack.js";
import type { MailMessage, Mailer } from "./mailer.js";

/** What a mail is, in the console's words. */
export const OUTBOX_KINDS = {
  /** Before s409 (email-code-signup): a confirm link. Kept so older outbox rows still read. */
  verify: "Confirm-address mail",
  code: "Email code mail",
  reset: "Password reset mail",
  "password-changed": "Password update notice",
  "recovery-used": "Recovery code used notice",
  deletion: "Account deletion notice",
  "address-changed": "Address changed notice",
  contact: "New player request (to you)",
  reply: "Reply to a player request",
  reopened: "Request reopened notice",
} as const;
export type OutboxKind = keyof typeof OUTBOX_KINDS;
/** Kinds whose message carries a live sign-in-grade link or code: kept in memory only. */
export const LINK_KINDS: ReadonlySet<string> = new Set<OutboxKind>(["verify", "reset", "code"]);

/** Wait after try n (1-based) before the next: 1 min, 5 min, 15 min, 1 h, 4 h; then give up (6 tries in about 5.5 h). */
export const OUTBOX_RETRY_MS = [60_000, 5 * 60_000, 15 * 60_000, 60 * 60_000, 4 * 60 * 60_000] as const;
/** A `sending` row this old was cut off by a crash or restart: it is tried again. */
// cap: engineering outbox stale claim age
export const OUTBOX_STALE_MS = 5 * 60_000;
/** Given-up rows stay in the console this long unless dismissed. */
// cap: storage outbox rows kept 14 days
export const OUTBOX_KEEP_MS = 14 * 24 * 60 * 60_000;

/** When to try again after `tries` failed tries, or null to give up (out of tries, or the mail's link expires first). */
export function nextRetryAt(tries: number, now: number, expiresAt: number | null): number | null {
  const wait = OUTBOX_RETRY_MS[tries - 1];
  if (wait === undefined) return null;
  const at = now + wait;
  return expiresAt !== null && at >= expiresAt ? null : at;
}

/**
 * The error a sysop reads: one line, no stack, capped, with every email address masked (`maskEmail`): a mail server's refusal
 * names the recipient ("550 5.1.1 <a@b.com>: Recipient address rejected"), and this text goes to the logs and the console
 * (SYS-platform-beta/mail-error-address-leak, found by net/privacyWrites.test.ts).
 */
export function errorText(err: unknown): string {
  const raw = err instanceof Error ? err.message : String(err);
  const masked = raw.replace(/[^\s<>"'(),;:@]+@[^\s<>"'(),;:@]+\.[A-Za-z]{2,}/g, (a) => maskEmail(a));
  return masked.replace(/\s+/g, " ").trim().slice(0, 300) || "unknown error";
}

export interface SendResult { ok: boolean; error?: string; /** Failed, but another try is planned. */ willRetry?: boolean }

export class MailOutbox {
  private inFlight = new Set<number>();
  /** Link mails' messages by row id (never in the DB). */
  private held = new Map<number, MailMessage>();

  constructor(private db: PlayerDatabase, private mailer: Mailer, private clock: Clock) {}

  /**
   * Record and send one mail. Resolves (never rejects) once the first try settles. `expiresAt` (ms): the mail's link dies
   * then, so no retry is planned past it.
   */
  async send(kind: OutboxKind, m: MailMessage, opts: { accountId?: number | null; expiresAt?: number | null } = {}): Promise<SendResult> {
    const now = this.clock.now();
    const id = this.db.outbox.addOutboxMail({
      kind, to: m.to, accountId: opts.accountId ?? null, message: LINK_KINDS.has(kind) ? null : JSON.stringify(m),
      expiresAt: opts.expiresAt ?? null, now,
    });
    if (LINK_KINDS.has(kind)) this.held.set(id, m);
    return this.attempt(id, kind, m, 1, opts.expiresAt ?? null);
  }

  /** Retry every due row once. Called from the server's admin poll; overlapping calls skip rows already in flight. */
  async pump(): Promise<void> {
    if (!this.mailer.configured) return;
    const now = this.clock.now();
    this.db.outbox.purgeOutbox(now - OUTBOX_KEEP_MS);
    const due = this.db.outbox.dueOutboxMail(now, OUTBOX_STALE_MS).filter((r) => !this.inFlight.has(r.id));
    await Promise.all(due.map((r) => this.retry(r, now)));
  }

  private async retry(r: OutboxRow, now: number): Promise<void> {
    const giveUp = (why: string) => { this.held.delete(r.id); this.db.outbox.outboxMailFailed(r.id, `${r.error ? `${r.error}; ` : ""}gave up: ${why}`, null); };
    if (r.expires_at !== null && now >= r.expires_at) return giveUp("its link expired");
    const m = r.message ? (JSON.parse(r.message) as MailMessage) : this.held.get(r.id);
    if (!m) return giveUp("the server restarted (the player can ask for a new link)");
    if (!this.db.outbox.claimOutboxMail(r.id, now)) return;
    await this.attempt(r.id, r.kind, m, r.tries + 1, r.expires_at);
  }

  private async attempt(id: number, kind: string, m: MailMessage, tries: number, expiresAt: number | null): Promise<SendResult> {
    this.inFlight.add(id);
    try {
      await this.mailer.send(m);
      this.db.outbox.deleteOutboxMail(id);
      this.held.delete(id);
      if (tries > 1) log("info", "mail_retry_sent", { id, kind, tries });
      return { ok: true };
    } catch (err) {
      const error = errorText(err);
      const next = nextRetryAt(tries, this.clock.now(), expiresAt);
      this.db.outbox.outboxMailFailed(id, error, next);
      if (next === null) this.held.delete(id);
      log(next === null ? "error" : "warn", next === null ? "mail_gave_up" : "mail_failed", { id, kind, tries, to: maskEmail(m.to), error });
      return { ok: false, error, willRetry: next !== null };
    } finally {
      this.inFlight.delete(id);
    }
  }
}

/** One row of the console's "Mail problems" list. The address is masked unless it is the sysop's own. */
export interface MailProblem {
  id: number;
  kind: string;
  what: string;
  to: string;
  account: string | null;
  state: "retry" | "failed";
  tries: number;
  error: string;
  createdAt: string;
  nextAt: string | null;
}

export function mailProblems(db: PlayerDatabase, sysopAddress: string | null | undefined): MailProblem[] {
  return db.outbox.outboxProblems().map((r) => ({
    id: r.id, kind: r.kind, what: (OUTBOX_KINDS as Record<string, string>)[r.kind] ?? r.kind,
    to: r.kind === "contact" || (sysopAddress && r.to_addr === sysopAddress) ? r.to_addr : maskEmail(r.to_addr),
    account: r.account_name, state: r.state === "failed" ? "failed" : "retry", tries: r.tries, error: r.error,
    createdAt: new Date(r.created_at).toISOString(), nextAt: r.next_at === null || r.state === "failed" ? null : new Date(r.next_at).toISOString(),
  }));
}
