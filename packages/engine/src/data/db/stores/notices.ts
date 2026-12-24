/**
 * Sysop notice mailings and their per-account sends (`notice_jobs`, `notice_sends`), on PlayerDatabase's connection as
 * `db.notices`. Moved verbatim from data/database.ts (SYS-platform-beta/split-server-and-database-files).
 */
import type Database from "better-sqlite3";
import type { NoticeJobRow, NoticeSendRow } from "../rows.js";
import { immediateTx } from "../tx.js";

export class NoticeStore {
  constructor(private readonly db: Database.Database) {}

  /** One IMMEDIATE transaction on PlayerDatabase's connection (data/db/tx.ts). */
  private tx<A extends unknown[], R>(fn: (...args: A) => R): (...args: A) => R {
    return immediateTx(this.db, fn);
  }

  /** Accounts that opted in to notices with a verified address, oldest first. */
  noticeRecipients(): { id: number; email: string }[] {
    return this.db.prepare(
      "SELECT id, email FROM accounts WHERE email IS NOT NULL AND email_verified_at IS NOT NULL AND email_notices = 1 AND deleting_at IS NULL ORDER BY id",
    ).all() as { id: number; email: string }[];
  }

  /** A new notice with one pending row per current recipient; returns the job id and the recipient count. */
  addNoticeJob(subject: string, body: string, now: number): { id: number; recipients: number } {
    return this.tx(() => {
      const to = this.noticeRecipients();
      const id = Number(this.db.prepare(
        "INSERT INTO notice_jobs (subject, body, state, recipients, created_at) VALUES (?, ?, 'sending', ?, ?)",
      ).run(subject, body, to.length, now).lastInsertRowid);
      const add = this.db.prepare("INSERT INTO notice_sends (job_id, account_id, email, state) VALUES (?, ?, ?, 'pending')");
      for (const r of to) add.run(id, r.id, r.email);
      if (to.length === 0) this.db.prepare("UPDATE notice_jobs SET state = 'done', finished_at = ? WHERE id = ?").run(now, id);
      return { id, recipients: to.length };
    })();
  }

  getNoticeJob(id: number): NoticeJobRow | undefined {
    return this.db.prepare("SELECT * FROM notice_jobs WHERE id = ?").get(id) as NoticeJobRow | undefined;
  }

  /** Newest first. */
  listNoticeJobs(limit = 20): NoticeJobRow[] {
    return this.db.prepare("SELECT * FROM notice_jobs ORDER BY id DESC LIMIT ?").all(limit) as NoticeJobRow[];
  }

  /** Every notice ever stored (the console's "Show older notices" knows when it has them all). */
  countNoticeJobs(): number {
    return (this.db.prepare("SELECT COUNT(*) AS n FROM notice_jobs").get() as { n: number }).n;
  }

  /** How many of a notice's failed addresses are still kept for a retry (they go {@link purgeNoticeSends} later). */
  countNoticeFailuresKept(jobId: number): number {
    return (this.db.prepare("SELECT COUNT(*) AS n FROM notice_sends WHERE job_id = ? AND state = 'failed'").get(jobId) as { n: number }).n;
  }

  /** The oldest job still sending: notices go out one at a time, in order. */
  activeNoticeJob(): NoticeJobRow | undefined {
    return this.db.prepare("SELECT * FROM notice_jobs WHERE state = 'sending' ORDER BY id LIMIT 1").get() as NoticeJobRow | undefined;
  }

  pendingNoticeSends(jobId: number, limit: number): NoticeSendRow[] {
    return this.db.prepare(
      "SELECT * FROM notice_sends WHERE job_id = ? AND state = 'pending' ORDER BY account_id LIMIT ?",
    ).all(jobId, limit) as NoticeSendRow[];
  }

  /** Settle one recipient and count it on the job. A sent or skipped row forgets its address. */
  settleNoticeSend(jobId: number, accountId: number, state: "sent" | "failed" | "skipped", error: string, now: number): void {
    this.tx(() => {
      const r = this.db.prepare(
        `UPDATE notice_sends SET state = ?, error = ?, at = ?, tries = tries + ?, email = CASE WHEN ? = 'failed' THEN email ELSE NULL END
          WHERE job_id = ? AND account_id = ? AND state = 'pending'`,
      ).run(state, error, now, state === "skipped" ? 0 : 1, state, jobId, accountId);
      if (r.changes > 0) this.db.prepare(`UPDATE notice_jobs SET ${state} = ${state} + 1 WHERE id = ?`).run(jobId);
    })();
  }

  /** Mark a sending job done once nothing is pending; true when it finished now. */
  finishNoticeJobIfDone(jobId: number, now: number): boolean {
    const left = this.db.prepare("SELECT COUNT(*) AS n FROM notice_sends WHERE job_id = ? AND state = 'pending'").get(jobId) as { n: number };
    if (left.n > 0) return false;
    return this.db.prepare("UPDATE notice_jobs SET state = 'done', finished_at = ? WHERE id = ? AND state = 'sending'").run(now, jobId).changes > 0;
  }

  /** Stop a job: what is still pending is skipped. False when it was not sending. */
  cancelNoticeJob(jobId: number, now: number): boolean {
    return this.tx(() => {
      if (this.db.prepare("UPDATE notice_jobs SET state = 'cancelled', finished_at = ? WHERE id = ? AND state = 'sending'").run(now, jobId).changes === 0) return false;
      const n = this.db.prepare(
        "UPDATE notice_sends SET state = 'skipped', error = 'cancelled', at = ?, email = NULL WHERE job_id = ? AND state = 'pending'",
      ).run(now, jobId).changes;
      this.db.prepare("UPDATE notice_jobs SET skipped = skipped + ? WHERE id = ?").run(n, jobId);
      return true;
    })();
  }

  /** Put a job's failed recipients back in line; returns how many. The job sends again. */
  retryNoticeFailures(jobId: number): number {
    return this.tx(() => {
      const n = this.db.prepare(
        "UPDATE notice_sends SET state = 'pending' WHERE job_id = ? AND state = 'failed' AND email IS NOT NULL",
      ).run(jobId).changes;
      if (n > 0) this.db.prepare("UPDATE notice_jobs SET failed = failed - ?, state = 'sending', finished_at = NULL WHERE id = ?").run(n, jobId);
      return n;
    })();
  }

  /** A job's failed recipients, with the account name. */
  noticeFailures(jobId: number): (NoticeSendRow & { account_name: string | null })[] {
    return this.db.prepare(
      `SELECT s.*, a.account_name FROM notice_sends s LEFT JOIN accounts a ON a.id = s.account_id
        WHERE s.job_id = ? AND s.state = 'failed' ORDER BY s.account_id`,
    ).all(jobId) as (NoticeSendRow & { account_name: string | null })[];
  }

  /** Per-address rows of jobs that ended before `before` (ms) go; the job and its counts stay as history. */
  purgeNoticeSends(before: number): void {
    this.db.prepare(
      "DELETE FROM notice_sends WHERE job_id IN (SELECT id FROM notice_jobs WHERE state != 'sending' AND finished_at < ?)",
    ).run(before);
  }
}
