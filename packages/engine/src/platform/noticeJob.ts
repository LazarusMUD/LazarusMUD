/**
 * SYS-platform-beta/email-pack-notice-job (platform audit gap 10): a sysop notice is a job, not a browser request. The admin
 * CLI stores it with one row per recipient; the running server sends it in batches of {@link NOTICE_BATCH} with a
 * {@link NOTICE_PAUSE_MS} pause, so a closed browser or a restart only pauses it. Each address's result is kept: the console
 * lists past notices, a notice's failures, and can retry them or cancel a notice part-way. Host plumbing (ADR-0021).
 *
 * Privacy: a recipient's address is kept only until its mail is settled (a failed one keeps it for a retry); the per-address
 * rows go {@link NOTICE_SENDS_KEEP_MS} after the notice ends, and an erased account's at once. The subject, body and counts
 * stay as history. A recipient who opted out, lost the confirmed address or asked for deletion after the notice was stored
 * is skipped, not mailed.
 */
import type { NoticeJobRow, PlayerDatabase } from "../data/database.js";
import type { Clock } from "../util/rng.js";
import { linkFor, maskEmail, NOTICE_BATCH, NOTICE_PAUSE_MS, noticeMail, oneClickFor, packOn, unsubscribeToken, unsubSecret } from "./emailPack.js";
import { log } from "@lazarus/protocol/log";
import type { Mailer, MailMessage } from "./mailer.js";
import { errorText } from "./outbox.js";

/** Per-address results are kept this long after a notice ends; the notice itself stays. */
// cap: storage notice send log kept 30 days
export const NOTICE_SENDS_KEEP_MS = 30 * 24 * 60 * 60_000;

/** Why a stored recipient is no longer mailed, or null when the mail should go. */
export function skipReason(db: PlayerDatabase, accountId: number, email: string | null): string | null {
  const a = db.findAccountById(accountId);
  if (!a) return "account erased";
  if (a.deleting_at) return "account pending deletion";
  if (!email || a.email !== email || !a.email_verified_at) return "address changed or removed";
  if (!a.email_notices) return "unsubscribed";
  return null;
}

/** The notice exactly as a recipient gets it (the unsubscribe links are this account's own). */
export function noticeFor(db: PlayerDatabase, mailer: Mailer, job: { subject: string; body: string }, accountId: number, email: string): MailMessage {
  const base = mailer.linkBase ?? "";
  const token = unsubscribeToken(unsubSecret(db), accountId, email);
  return noticeMail(email, job.subject, job.body, linkFor(base, "unsubscribe", token), mailer.name ?? "the game", oneClickFor(base, token));
}

/** A preview or a copy to the sysop: the same mail, with an unsubscribe link that does nothing. */
export function noticePreview(mailer: Mailer, to: string, subject: string, body: string): MailMessage {
  const base = mailer.linkBase ?? "";
  return noticeMail(to, subject, body, linkFor(base, "unsubscribe", "preview"), mailer.name ?? "the game");
}

/** The server's sender: one batch per call at most, and not before the pause after the last one. */
export class NoticeSender {
  private busy = false;
  private lastBatchAt = -Infinity;
  private purgedAt = -Infinity;

  constructor(
    private db: PlayerDatabase, private mailer: Mailer, private clock: Clock,
    private opts: { batch?: number; pauseMs?: number } = {},
  ) {}

  /** Send the next batch of the oldest unfinished notice, if one is due. Waits while email is off (the job keeps). */
  async step(): Promise<void> {
    if (this.busy) return;
    const now = this.clock.now();
    if (now - this.purgedAt >= 60 * 60_000) {
      this.purgedAt = now;
      this.db.notices.purgeNoticeSends(now - NOTICE_SENDS_KEEP_MS);
    }
    if (!packOn(this.db, this.mailer)) return;
    if (now - this.lastBatchAt < (this.opts.pauseMs ?? NOTICE_PAUSE_MS)) return;
    const job = this.db.notices.activeNoticeJob();
    if (!job) return;
    this.busy = true;
    try {
      await this.batch(job);
    } finally {
      this.busy = false;
      this.lastBatchAt = this.clock.now();
    }
  }

  private async batch(job: NoticeJobRow): Promise<void> {
    const rows = this.db.notices.pendingNoticeSends(job.id, this.opts.batch ?? NOTICE_BATCH);
    await Promise.all(rows.map(async (r) => {
      const why = skipReason(this.db, r.account_id, r.email);
      if (why) return this.db.notices.settleNoticeSend(job.id, r.account_id, "skipped", why, this.clock.now());
      try {
        await this.mailer.send(noticeFor(this.db, this.mailer, job, r.account_id, r.email!));
        this.db.notices.settleNoticeSend(job.id, r.account_id, "sent", "", this.clock.now());
      } catch (err) {
        const error = errorText(err);
        this.db.notices.settleNoticeSend(job.id, r.account_id, "failed", error, this.clock.now());
        log("warn", "notice_mail_failed", { job: job.id, to: maskEmail(r.email!), error });
      }
    }));
    if (this.db.notices.finishNoticeJobIfDone(job.id, this.clock.now())) {
      const j = this.db.notices.getNoticeJob(job.id)!;
      log("info", "notice_done", { job: j.id, recipients: j.recipients, sent: j.sent, failed: j.failed, skipped: j.skipped });
    }
  }
}

/** One row of the console's notice history. */
export interface NoticeSummary {
  id: number;
  subject: string;
  state: "sending" | "done" | "cancelled";
  recipients: number;
  sent: number;
  failed: number;
  /** Failed addresses still kept for a retry; 0 once they go {@link NOTICE_SENDS_KEEP_MS} after the notice ends. */
  failedKept: number;
  skipped: number;
  createdAt: string;
  finishedAt: string | null;
}

/** SYS-platform-beta/email-notices-collapse: the console shows this many notices until the sysop asks for older ones. */
export const NOTICES_SHOWN = 5;
/** Each ***Show older notices*** press adds this many. */
export const NOTICES_MORE = 20;

/** The newest `limit` notices, newest first. */
export function noticeHistory(db: PlayerDatabase, limit = NOTICES_SHOWN): NoticeSummary[] {
  return db.notices.listNoticeJobs(limit).map((j) => ({
    id: j.id, subject: j.subject, state: j.state, recipients: j.recipients, sent: j.sent, failed: j.failed,
    failedKept: j.failed ? db.notices.countNoticeFailuresKept(j.id) : 0, skipped: j.skipped,
    createdAt: new Date(j.created_at).toISOString(), finishedAt: j.finished_at === null ? null : new Date(j.finished_at).toISOString(),
  }));
}

/** A notice's failed recipients for the console: the address masked, the account named. */
export function noticeFailureList(db: PlayerDatabase, jobId: number): { account: string | null; to: string; error: string; tries: number; at: string | null }[] {
  return db.notices.noticeFailures(jobId).map((r) => ({
    account: r.account_name, to: r.email ? maskEmail(r.email) : "(address gone)", error: r.error, tries: r.tries,
    at: r.at === null ? null : new Date(r.at).toISOString(),
  }));
}
