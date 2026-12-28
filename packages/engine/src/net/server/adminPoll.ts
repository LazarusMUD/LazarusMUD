/**
 * The admin poll: queued admin rows, and the mail outbox, notice and bug-report passes it paces.
 * Moved verbatim from net/server.ts (SYS-platform-beta/engine-server-ts-split); state other parts use stays on GameServer
 * (`this.x` became `this.host.x`).
 */
import { logError } from "@lazarus/protocol/log";
import type { Subsystem } from "../../loop.js";
import { NoticeSender } from "../../platform/noticeJob.js";
import { MailOutbox } from "../../platform/outbox.js";
import type { GameServer } from "../server.js";

/** console-instant-reads: the notice sender steps at most this often (the admin poll ran every 3 s before it went to 1 s). */
// cap: engineering notice send pacing
const NOTICE_STEP_MS = 3_000;

/** bug-report-lifecycle (audit gap 25): the forward pass retries what did not reach GitHub this often. */
// cap: engineering bug-report pass interval
export const BUG_PASS_MS = 60 * 60_000;

/** The GameServer members AdminPoll reaches (state stays on GameServer). */
export type AdminPollHost = Pick<GameServer,
  | "admin"
  | "adminInFlight"
  | "bugForwardPass"
  | "bugForwarder"
  | "bugs"
  | "clock"
  | "mailer"
  | "outbox"
  | "playerDb"
  | "pollAdminCommands"
>;

export class AdminPoll {
  constructor(private readonly host: AdminPollHost) {}

  /** SYS-platform-beta/admin-tools: the operator CLI queues rows in `admin_commands`; this executes each once. */
  createAdminSubsystem(intervalSeconds = 1): Subsystem {
    return { name: "admin", cadence: intervalSeconds, update: () => this.host.pollAdminCommands() };
  }

  /** When stray lookups were last purged (ms, server clock). */
  private adminPurgedAt = -Infinity;

  /** SYS-platform-beta/email-outbox: every mail goes through it (retry + the console's Mail problems). */
  private outboxInstance: MailOutbox | null = null;
  get outbox(): MailOutbox | null {
    if (!this.outboxInstance && this.host.playerDb && this.host.mailer) this.outboxInstance = new MailOutbox(this.host.playerDb, this.host.mailer, this.host.clock);
    return this.outboxInstance;
  }
  /** SYS-platform-beta/email-pack-notice-job: sends stored notices in paced batches from the admin poll. */
  private noticeSenderInstance: NoticeSender | null = null;
  private get noticeSender(): NoticeSender | null {
    if (!this.noticeSenderInstance && this.host.playerDb && this.host.mailer) this.noticeSenderInstance = new NoticeSender(this.host.playerDb, this.host.mailer, this.host.clock);
    return this.noticeSenderInstance;
  }
  /** When the notice sender last stepped (ms, server clock). */
  private noticeSteppedAt = -Infinity;
  /** When the outbox was last pumped (ms, server clock). */
  private outboxPumpedAt = -Infinity;
  /** bug-report-lifecycle (audit gap 25): when the forward pass last started (first one 2 min after boot), and the
   *  running pass (one at a time: the hourly timer and the console's Forward now share it). */
  bugPassAt = -Infinity;
  private bugPassRunning: Promise<string> | null = null;

  pollAdminCommands(): void {
    const db = this.host.playerDb;
    if (!db) return;
    // A lookup's reader deletes it; one queued while the server was down, or whose reader gave up, is purged once it is
    // 5 minutes old (SYS-platform-beta/console-command-queue). The first poll after a deploy clears the old pile.
    const now = this.host.clock.now();
    if (now - this.adminPurgedAt >= 60_000) {
      this.adminPurgedAt = now;
      db.adminCommands.purgeAdminLookups(new Date(now - 5 * 60_000).toISOString());
    }
    if (now - this.outboxPumpedAt >= 15_000 && this.host.outbox) {
      this.outboxPumpedAt = now;
      this.host.outbox.pump().catch((err) => logError("mail_outbox_failed", err));
    }
    // console-instant-reads: the poll went from every 3 s to every 1 s; the notice batches keep the 3 s they had
    if (now - this.noticeSteppedAt >= NOTICE_STEP_MS) {
      this.noticeSteppedAt = now;
      this.noticeSender?.step().catch((err) => logError("notice_job_failed", err));
    }
    if (this.host.bugForwarder && now - this.bugPassAt >= BUG_PASS_MS) this.host.bugForwardPass().catch((err) => logError("bug_pass_failed", err));
    for (const cmd of db.adminCommands.pendingAdminCommands()) {
      if (this.host.adminInFlight.has(cmd.id)) continue;
      void this.host.admin.runAdminRow(db, cmd);
    }
  }

  /** The forward pass (one at a time): hourly, and on the console's Forward now. */
  bugForwardPass(): Promise<string> {
    if (this.bugPassRunning) return this.bugPassRunning;
    this.bugPassAt = this.host.clock.now();
    const run = this.host.bugs.runBugForwardPass().finally(() => {
      this.bugPassRunning = null;
    });
    this.bugPassRunning = run;
    return run;
  }
}
