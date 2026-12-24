import type Database from "better-sqlite3";

/**
 * Every transaction on this connection takes the write lock at BEGIN (IMMEDIATE), so it waits (busy_timeout) for another
 * connection's write (the save worker's batch, the console worker, the admin CLI) instead of failing: a plain BEGIN that
 * reads first and then writes gets SQLITE_BUSY at once while another connection holds the write lock (SQLite returns
 * instead of waiting there, to avoid a deadlock). SYS-platform-beta/save-writer-background.
 * Shared by PlayerDatabase and its stores (data/db/stores/), which all use its one connection.
 */
export function immediateTx<A extends unknown[], R>(db: Database.Database, fn: (...args: A) => R): (...args: A) => R {
  return db.transaction(fn).immediate;
}
