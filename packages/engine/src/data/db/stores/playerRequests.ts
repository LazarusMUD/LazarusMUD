/**
 * Player requests to the sysop (`player_requests`), on PlayerDatabase's connection as
 * `db.requests`. Moved verbatim from data/database.ts (SYS-platform-beta/split-server-and-database-files).
 */
import type Database from "better-sqlite3";
import type { Clock } from "../../../util/rng.js";
import type { PlayerRequestRow } from "../rows.js";

export class PlayerRequestStore {
  constructor(private readonly db: Database.Database, private readonly clock: Clock) {}

  addPlayerRequest(r: { accountId: number; accountName: string; kind: string; text: string; contact: string }): { id: number; createdAt: string } {
    const createdAt = this.clock.isoNow();
    const result = this.db
      .prepare("INSERT INTO player_requests (account_id, account_name, kind, text, contact, created_at) VALUES (?, ?, ?, ?, ?, ?)")
      .run(r.accountId, r.accountName, r.kind, r.text, r.contact, createdAt);
    return { id: Number(result.lastInsertRowid), createdAt };
  }

  getPlayerRequest(id: number): PlayerRequestRow | undefined {
    return this.db.prepare("SELECT * FROM player_requests WHERE id = ?").get(id) as PlayerRequestRow | undefined;
  }

  listPlayerRequests(opts: { accountId?: number; openOnly?: boolean } = {}): PlayerRequestRow[] {
    const where: string[] = [];
    const args: unknown[] = [];
    if (opts.accountId !== undefined) {
      where.push("account_id = ?");
      args.push(opts.accountId);
    }
    if (opts.openOnly) where.push("status = 'open'");
    return this.db
      .prepare(`SELECT * FROM player_requests ${where.length ? `WHERE ${where.join(" AND ")}` : ""} ORDER BY id DESC`)
      .all(...args) as PlayerRequestRow[];
  }

  closePlayerRequest(id: number, reply: string, note: string): boolean {
    return this.db
      .prepare(
        "UPDATE player_requests SET status = 'closed', reply = ?, note = ?, closed_at = ?, reply_seen_at = NULL WHERE id = ? AND status = 'open'",
      )
      .run(reply, note, this.clock.isoNow(), id).changes > 0;
  }

  /** Keeps reply and note; the sysop overwrites them on the next close. */
  reopenPlayerRequest(id: number): boolean {
    return this.db
      .prepare("UPDATE player_requests SET status = 'open', closed_at = NULL WHERE id = ? AND status = 'closed'")
      .run(id).changes > 0;
  }

  /** The player cleared these answers from Notices. Each is matched by its close, so a later answer to the same request stays unseen. */
  markAnswersSeen(accountId: number, answers: readonly { bug: boolean; id: number; at: string }[]): void {
    const now = this.clock.isoNow();
    const where = "WHERE account_id = ? AND id = ? AND closed_at = ? AND reply_seen_at IS NULL";
    const request = this.db.prepare(`UPDATE player_requests SET reply_seen_at = ? ${where} AND status = 'closed'`);
    const bug = this.db.prepare(`UPDATE bug_reports SET reply_seen_at = ? ${where}`);
    this.db.transaction(() => {
      for (const a of answers) (a.bug ? bug : request).run(now, accountId, a.id, a.at);
    })();
  }

  /** Requests and (bug-report-lifecycle) bug reports: the player viewed Contact the sysop. */
  markRequestRepliesSeen(accountId: number): void {
    const now = this.clock.isoNow();
    this.db
      .prepare("UPDATE player_requests SET reply_seen_at = ? WHERE account_id = ? AND status = 'closed' AND reply_seen_at IS NULL")
      .run(now, accountId);
    this.db
      .prepare("UPDATE bug_reports SET reply_seen_at = ? WHERE account_id = ? AND closed_at IS NOT NULL AND reply_seen_at IS NULL")
      .run(now, accountId);
  }

  /** Closed requests and dealt-with bug reports the player has not viewed yet. */
  unseenRequestReplies(accountId: number): number {
    const row = this.db
      .prepare(
        `SELECT (SELECT COUNT(*) FROM player_requests WHERE account_id = ? AND status = 'closed' AND reply_seen_at IS NULL)
              + (SELECT COUNT(*) FROM bug_reports WHERE account_id = ? AND closed_at IS NOT NULL AND reply_seen_at IS NULL) AS n`,
      )
      .get(accountId, accountId) as { n: number };
    return row.n;
  }

  setRequestIssueSync(id: number, state: "" | "open" | "closed"): void {
    this.db.prepare("UPDATE player_requests SET issue_sync = ? WHERE id = ?").run(state, id);
  }

  listRequestsNeedingSync(): PlayerRequestRow[] {
    return this.db
      .prepare("SELECT * FROM player_requests WHERE issue_sync != '' AND forwarded_url IS NOT NULL ORDER BY id")
      .all() as PlayerRequestRow[];
  }

  listUnforwardedOpenRequests(): PlayerRequestRow[] {
    return this.db
      .prepare("SELECT * FROM player_requests WHERE status = 'open' AND forwarded_url IS NULL ORDER BY id")
      .all() as PlayerRequestRow[];
  }

  markPlayerRequestForwarded(id: number, url: string): void {
    this.db.prepare("UPDATE player_requests SET forwarded_url = ? WHERE id = ?").run(url, id);
  }
}
