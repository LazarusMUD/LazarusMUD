// SYS-platform-beta/second-engine-same-store: one game server per player database. Two on the same file save over each other.
// The lock is an exclusive SQLite transaction on an empty file beside it, held until the process ends: the system lets go of it
// even after a kill, so a copied or left-over one locks nobody out. A file SQLite cannot read (junk in it), or that this user cannot
// write, gives no lock: the server starts with a warning (`unavailable`).
import { accessSync, constants, mkdirSync, realpathSync } from "node:fs";
import { dirname } from "node:path";
import Database from "better-sqlite3";

/** Added to the player database's name. A dot, not a dash: a restore and an update move every `players.db-*` file with players.db. */
export const STORE_LOCK_SUFFIX = ".engine-lock";

/** Longer than the 30 s a server may take to stop (compose.yaml stop_grace_period), and with the start that follows (10 s with 4,900 characters on half a CPU, s893) well inside the health check's 120 s start period. */
export const STORE_LOCK_WAIT_S = 60; // cap: engineering a stopping server's 30 s, twice over

/** Held for the life of the process: a collected handle closes, and that lets go of the lock. Nothing else here may open the file (closing any descriptor to it drops a POSIX lock). */
let held: Database.Database | null = null;

export interface StoreLockHooks {
  /** Called once, when another server holds it and the wait begins. */
  onWait?(): void;
  sleep?(ms: number): Promise<void>;
  waitS?: number;
}

/**
 * Take the lock of the player database at `dbPath`. `held` = another server still has it after the wait. `unavailable` = it cannot be
 * asked here (a folder or a disk that takes no locks): the caller starts without it, as every server did before.
 */
export async function takeStoreLock(dbPath: string, hooks: StoreLockHooks = {}): Promise<{ state: "taken" | "held" } | { state: "unavailable"; error: string }> {
  if (held) return { state: "taken" };
  const sleep = hooks.sleep ?? ((ms) => new Promise<void>((r) => setTimeout(r, ms)));
  let db: Database.Database | null = null;
  try {
    mkdirSync(dirname(dbPath), { recursive: true });
    let store = dbPath;
    try { store = realpathSync(dbPath); } catch { /* no player database yet */ }
    db = new Database(store + STORE_LOCK_SUFFIX, { timeout: 0 });
    for (let waited = 0; ; waited++) {
      try {
        db.exec("BEGIN EXCLUSIVE");
        // SQLite opens a file it may not write read-only and still grants this, to everyone at once: that locks nobody out.
        accessSync(store + STORE_LOCK_SUFFIX, constants.W_OK);
        held = db;
        return { state: "taken" };
      } catch (e) {
        if (!String((e as { code?: unknown }).code).startsWith("SQLITE_BUSY")) throw e;
      }
      if (waited >= (hooks.waitS ?? STORE_LOCK_WAIT_S)) break;
      if (waited === 0) hooks.onWait?.();
      await sleep(1000);
    }
    db.close();
    return { state: "held" };
  } catch (e) {
    try { db?.close(); } catch { /* the first error is the one to tell */ }
    return { state: "unavailable", error: (e as Error).message };
  }
}

export const storeHeldText = (dbPath: string): string =>
  `Another game server is already using the player database ${dbPath}. This one did not start: two servers on one database save over each other. Stop the other server, then start this one again.`;
