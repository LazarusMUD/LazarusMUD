/**
 * The console's command queue and the sysop action log (`admin_commands`), on PlayerDatabase's connection as
 * `db.adminCommands`. Moved verbatim from data/database.ts (SYS-platform-beta/split-server-and-database-files).
 */
import type Database from "better-sqlite3";
import type { Clock } from "../../../util/rng.js";
import { ADMIN_LOOKUP_SQL, ADMIN_CANCELLED, type AdminCommandRow } from "../rows.js";

export class AdminCommandStore {
  constructor(private readonly db: Database.Database, private readonly clock: Clock) {}

  /** Set by the CLI for the rows it queues or records (SYS-platform-beta/console-actions-origin); null = unrecorded. */
  adminOrigin: string | null = null;

  enqueueAdminCommand(verb: string, arg = ""): number {
    const r = this.db.prepare("INSERT INTO admin_commands (verb, arg, created_at, origin) VALUES (?, ?, ?, ?)").run(verb, arg, this.clock.isoNow(), this.adminOrigin);
    return Number(r.lastInsertRowid);
  }

  /**
   * SYS-platform-beta/console-audit-trail (audit gap 43): a CLI verb that changes the DB itself, with no server step,
   * is logged as an already-finished row, so Recent sysop actions lists it and the server's poll never runs it.
   */
  recordAdminAction(verb: string, arg: string, result: string): number {
    const now = this.clock.isoNow();
    const r = this.db.prepare("INSERT INTO admin_commands (verb, arg, created_at, done_at, result, origin) VALUES (?, ?, ?, ?, ?, ?)").run(verb, arg, now, now, result, this.adminOrigin);
    return Number(r.lastInsertRowid);
  }

  pendingAdminCommands(): AdminCommandRow[] {
    return this.db.prepare("SELECT * FROM admin_commands WHERE done_at IS NULL ORDER BY id").all() as AdminCommandRow[];
  }

  completeAdminCommand(id: number, result: string): void {
    this.db.prepare("UPDATE admin_commands SET done_at = ?, result = ? WHERE id = ? AND done_at IS NULL").run(this.clock.isoNow(), result, id);
  }

  getAdminCommand(id: number): AdminCommandRow | undefined {
    return this.db.prepare("SELECT * FROM admin_commands WHERE id = ?").get(id) as AdminCommandRow | undefined;
  }

  /** The newest finished row of `verb` (admin/resetWorld.ts lastResetOutcome). */
  lastAdminAction(verb: string): AdminCommandRow | undefined {
    return this.db.prepare("SELECT * FROM admin_commands WHERE verb = ? AND done_at IS NOT NULL ORDER BY id DESC LIMIT 1").get(verb) as AdminCommandRow | undefined;
  }

  /** The sysop's actions, newest last: lookups (`isAdminLookup`) are left out (SYS-platform-beta/console-command-queue). */
  listAdminCommands(limit = 20, withLookups = false, beforeId?: number): AdminCommandRow[] {
    // beforeId: the page before an already-shown row (the console's "Earlier" fold, SYS-platform-beta/console-logs-grouped).
    const conds = [...(withLookups ? [] : [`NOT (${ADMIN_LOOKUP_SQL})`]), ...(beforeId === undefined ? [] : ["id < ?"])];
    const where = conds.length ? `WHERE ${conds.join(" AND ")}` : "";
    const params = beforeId === undefined ? [limit] : [beforeId, limit];
    return (this.db.prepare(`SELECT * FROM admin_commands ${where} ORDER BY id DESC LIMIT ?`).all(...params) as AdminCommandRow[]).reverse();
  }

  /** Drop one row (the CLI clears its own lookup once read, answered or not). */
  deleteAdminCommand(id: number): void {
    this.db.prepare("DELETE FROM admin_commands WHERE id = ?").run(id);
  }

  /**
   * Withdraw a waiting action before the server runs it: it is marked done with `ADMIN_CANCELLED`, so the server's next poll
   * skips it. False when it already ran (or never existed).
   */
  cancelAdminCommand(id: number): boolean {
    return this.db.prepare("UPDATE admin_commands SET done_at = ?, result = ? WHERE id = ? AND done_at IS NULL").run(this.clock.isoNow(), ADMIN_CANCELLED, id).changes > 0;
  }

  /** Lookups queued before `beforeIso` (a lookup's reader has given up by then); returns how many went. */
  purgeAdminLookups(beforeIso: string): number {
    return this.db.prepare(`DELETE FROM admin_commands WHERE (${ADMIN_LOOKUP_SQL}) AND created_at < ?`).run(beforeIso).changes;
  }
}
