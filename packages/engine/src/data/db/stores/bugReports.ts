/**
 * Bug reports (`bug_reports`), on PlayerDatabase's connection as
 * `db.bugs`. Moved verbatim from data/database.ts (SYS-platform-beta/split-server-and-database-files).
 */
import type Database from "better-sqlite3";
import type { Clock } from "../../../util/rng.js";
import { BUG_SPEECH_KEEP_DAYS, scrubSnapshotSpeech, type BugSnapshot } from "../../../platform/bugReports.js";
import type { BugReportRow } from "../rows.js";

export class BugReportStore {
  constructor(private readonly db: Database.Database, private readonly clock: Clock) {}

  addBugReport(r: { accountId: number | null; accountName: string | null; playerName: string | null; text: string; snapshot: string }): { id: number; createdAt: string } {
    const createdAt = this.clock.isoNow();
    const result = this.db
      .prepare(
        "INSERT INTO bug_reports (created_at, account_id, account_name, player_name, text, snapshot) VALUES (?, ?, ?, ?, ?, ?)",
      )
      .run(createdAt, r.accountId, r.accountName, r.playerName, r.text, r.snapshot);
    return { id: Number(result.lastInsertRowid), createdAt };
  }

  markBugReportForwarded(id: number, url: string): void {
    this.db
      .prepare("UPDATE bug_reports SET forwarded_url = ?, forwarded_at = ?, forward_tried_at = NULL, forward_error = '' WHERE id = ?")
      .run(url, this.clock.isoNow(), id);
  }

  /** A forward that failed: when, and GitHub's answer in plain words (the console card shows it). */
  markBugForwardFailed(id: number, error: string): void {
    this.db.prepare("UPDATE bug_reports SET forward_tried_at = ?, forward_error = ? WHERE id = ?").run(this.clock.isoNow(), error, id);
  }

  /** Dealt with: false when there is no such open report. The reply is unseen until the player views Contact the sysop. */
  closeBugReport(id: number, reply: string, by: "console" | "github"): boolean {
    return this.db
      .prepare("UPDATE bug_reports SET closed_at = ?, closed_by = ?, reply = ?, reply_seen_at = NULL WHERE id = ? AND closed_at IS NULL")
      .run(this.clock.isoNow(), by, reply, id).changes > 0;
  }

  setBugIssueSync(id: number, state: "" | "closed"): void {
    this.db.prepare("UPDATE bug_reports SET issue_sync = ? WHERE id = ?").run(state, id);
  }

  /** The open report whose GitHub issue is `url` (a GitHub close marks it dealt with). */
  findOpenBugReportByUrl(url: string): BugReportRow | undefined {
    return this.db.prepare("SELECT * FROM bug_reports WHERE forwarded_url = ? AND closed_at IS NULL").get(url) as BugReportRow | undefined;
  }

  /**
   * SYS-platform-beta/bug-report-other-speech: past BUG_SPEECH_KEEP_DAYS a report's snapshot loses the game output, the screen
   * lines and the room's player names (other players' speech); the tester's words, reply and own input stay. Idempotent.
   */
  purgeBugSnapshotSpeech(): number {
    const cutoff = new Date(this.clock.now() - BUG_SPEECH_KEEP_DAYS * 86_400_000).toISOString();
    const rows = this.db.prepare("SELECT id, snapshot FROM bug_reports WHERE created_at < ?").all(cutoff) as { id: number; snapshot: string }[];
    const upd = this.db.prepare("UPDATE bug_reports SET snapshot = ? WHERE id = ?");
    let n = 0;
    for (const r of rows) {
      let snap: BugSnapshot;
      try { snap = JSON.parse(r.snapshot) as BugSnapshot; } catch { continue; }
      const next = JSON.stringify(scrubSnapshotSpeech(snap));
      if (next !== r.snapshot) { upd.run(next, r.id); n++; }
    }
    return n;
  }

  getBugReport(id: number): BugReportRow | undefined {
    return this.db.prepare("SELECT * FROM bug_reports WHERE id = ?").get(id) as BugReportRow | undefined;
  }

  /**
   * `unforwardedOnly`: open reports that never reached GitHub (a dealt-with one needs no issue). `openOnly`: not dealt
   * with. `needsSync`: a close still owed to the issue. `accountId`: one reporter's.
   */
  listBugReports(opts: { unforwardedOnly?: boolean; openOnly?: boolean; needsSync?: boolean; accountId?: number } = {}): BugReportRow[] {
    const where: string[] = [];
    const args: unknown[] = [];
    if (opts.unforwardedOnly) where.push("forwarded_url IS NULL AND closed_at IS NULL");
    if (opts.openOnly) where.push("closed_at IS NULL");
    if (opts.needsSync) where.push("issue_sync != '' AND forwarded_url IS NOT NULL");
    if (opts.accountId !== undefined) {
      where.push("account_id = ?");
      args.push(opts.accountId);
    }
    const clause = where.length ? `WHERE ${where.join(" AND ")}` : "";
    return this.db.prepare(`SELECT * FROM bug_reports ${clause} ORDER BY id`).all(...args) as BugReportRow[];
  }
}
