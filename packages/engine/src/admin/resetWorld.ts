import { randomUUID } from "node:crypto";
import { accessSync, constants, existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import Database from "better-sqlite3";
import { PlayerDatabase } from "../data/database.js";
import { rowCounts } from "../platform/backups.js";
import { backupFirst, freshPlayersFile, LAST_RESET_KEY, newAsideDir, playersStopped, swapPlayersDb } from "./worldSwitch.js";

/*
 * SYS-platform-beta/reset-world (owner s847): the console's "Reset world". The world is as on a first boot of the same world: no
 * characters, gangs, saved monsters, boss timers, floors, moved exits, shop stock or limited-item counts. Accounts and the
 * host's own data stay, and so do the world and its published edits (content.db, editor.db, play counts, undo points).
 *
 * It runs at the boot, before anything reads players.db. The restart that was asked for leaves a marker file beside
 * players.db; a file and not a setting, because the backup taken first would hold the setting and reset again once restored.
 *   1. a backup; when it fails nothing is reset, and the old world boots;
 *   2. a fresh players.db with the accounts and the host's tables (worldSwitch.ts freshPlayersFile), named by the marker's id;
 *   3. one rename puts it in place, the old file goes to `world-switch/<stamp>/` (swapPlayersDb), and the marker goes.
 * Exactly once: the fresh file holds the id, so a boot that finds the marker and that id only drops the marker.
 */

export const RESET_MARKER = "reset-world.json";
/** A marker older than this is dropped unused: a host that stayed down and was then restored or repaired is not reset. */
// cap: engineering age of a waiting reset, far longer than any restart takes
export const RESET_MARKER_MAX_MS = 3600_000;
/** A marker three boots could not finish with (the process died each time) is dropped: every try makes a backup, which pushes old ones out. */
// cap: engineering boots that may try one reset
export const RESET_TRIES = 3;
/** How often and how long the boot waits for another reader (a console command) to let go of players.db. */
// cap: engineering short waits for another reader of players.db, 5 s in all
const BUSY_TRIES = 20;
// cap: engineering wait between tries
const BUSY_WAIT_MS = 250;

/** What the server needs to take a request for a reset (net/server/admin.ts) and to hand it to the next boot (maintenance.ts). */
export interface ResetWorldRequest {
  /** Why a request is refused, in the sysop's words; null = it is taken. */
  refusal(): string | null;
  /** The countdown reached 0: leave the marker. Null = written; else the reason, which the sysop's log has too. */
  ask(db: PlayerDatabase | null): string | null;
}

export function resetWorldRequest(o: { dbPath: string; backupDir: string | undefined; now?: () => Date }): ResetWorldRequest {
  return {
    refusal: () => {
      if (!o.backupDir) return "No reset was scheduled. The game server has no backup folder, so the players cannot be backed up first.";
      try {
        mkdirSync(o.backupDir, { recursive: true });
        accessSync(o.backupDir, constants.W_OK);
      } catch {
        return "No reset was scheduled. The game server cannot write to its backup folder, so the players cannot be backed up first.";
      }
      return null;
    },
    ask: (db) => {
      try {
        writeResetMarker(o.dbPath, randomUUID(), (o.now ?? (() => new Date()))());
        return null;
      } catch (err) {
        const error = err instanceof Error ? err.message : String(err);
        db?.adminCommands.recordAdminAction(RESET_ACTION, "", RESET_FAILED + error);
        return error;
      }
    },
  };
}

/** The sysop action log's verb for a reset that ran or failed, and how a failed one's result starts. */
const RESET_ACTION = "reset-world";
const RESET_FAILED = "failed, nothing was reset: ";

/** How the last reset ended, from the sysop action log (a restore keeps the log); null = none was ever tried. */
export function lastResetOutcome(db: PlayerDatabase): { at: string; ok: boolean; error?: string } | null {
  const row = db.adminCommands.lastAdminAction(RESET_ACTION);
  if (!row) return null;
  const result = row.result ?? "";
  return result.startsWith(RESET_FAILED) ? { at: row.created_at, ok: false, error: result.slice(RESET_FAILED.length) } : { at: row.created_at, ok: true };
}

const markerPath = (dbPath: string): string => join(dirname(dbPath), RESET_MARKER);

/** Ask the next boot for a reset. Written whole or not at all. */
export function writeResetMarker(dbPath: string, id: string, now: Date, tries = 0): void {
  const path = markerPath(dbPath);
  writeFileSync(`${path}.tmp`, JSON.stringify({ id, at: now.toISOString(), tries }), { mode: 0o600 });
  renameSync(`${path}.tmp`, path);
}

export function dropResetMarker(dbPath: string): void {
  rmSync(markerPath(dbPath), { force: true });
}

function readMarker(dbPath: string): { id: string; at: number; tries: number } | null {
  try {
    const j = JSON.parse(readFileSync(markerPath(dbPath), "utf8")) as { id?: unknown; at?: unknown; tries?: unknown };
    const at = Date.parse(String(j.at));
    return typeof j.id === "string" && j.id && Number.isFinite(at) ? { id: j.id, at, tries: Number(j.tries) || 0 } : null;
  } catch {
    return null;
  }
}

export type ResetOutcome =
  | { kind: "done"; id: string; backup: string; accounts: number; players: number; keptAccounts: number; movedTo: string }
  | { kind: "already" | "expired"; id: string | null }
  | { kind: "failed"; id: string; error: string };

/** The boot's step, before players.db is opened. Null = no reset was asked for. Never throws: a failed one boots the old world. */
export async function runPendingReset(o: {
  dbPath: string; contentDb: string; backupDir: string | undefined; now: Date; build: string | undefined; wait?: (ms: number) => Promise<void>;
}): Promise<ResetOutcome | null> {
  if (!existsSync(markerPath(o.dbPath))) return null;
  const marker = readMarker(o.dbPath);
  // first: a reset that is in the file was done, however old its marker is
  if (marker && lastResetId(o.dbPath) === marker.id) {
    tryDropMarker(o.dbPath);
    return { kind: "already", id: marker.id };
  }
  if (!marker || Math.abs(o.now.getTime() - marker.at) > RESET_MARKER_MAX_MS || !existsSync(o.dbPath)) {
    tryDropMarker(o.dbPath);
    recordFailure(o.dbPath, "the request was too old or could not be read");
    return { kind: "expired", id: marker?.id ?? null };
  }
  const { id } = marker;
  try {
    if (marker.tries >= RESET_TRIES) throw new Error(`The server stopped during the reset ${marker.tries} times.`);
    writeResetMarker(o.dbPath, id, new Date(marker.at), marker.tries + 1);
    const { backupDir } = o;
    if (!backupDir) throw new Error("No backup folder is set, so the players cannot be backed up first.");
    await notInUse(o.dbPath, o.wait ?? ((ms) => new Promise((r) => setTimeout(r, ms))));
    const counts = rowCounts(o.dbPath);
    const { backup, wasClosed } = await backupFirst({ ...o, backupDir }, `backed up ${counts.accounts} account(s), ${counts.players} character(s) before the reset`, RESET_ACTION);
    const { fresh, keptAccounts } = freshPlayersFile(o.dbPath, o.now, wasClosed, id);
    const { rel, aside } = newAsideDir(dirname(o.dbPath), o.now);
    swapPlayersDb(o.dbPath, fresh, aside);
    tryDropMarker(o.dbPath); // left behind, it finds its id in the file at the next boot
    return { kind: "done", id, backup, ...counts, keptAccounts, movedTo: rel };
  } catch (err) {
    const error = err instanceof Error ? err.message : String(err);
    tryDropMarker(o.dbPath);
    recordFailure(o.dbPath, error);
    return { kind: "failed", id, error };
  }
}

/** A marker that cannot be removed (a read-only folder) must not stop the boot: its age, its tries or its id ends it. */
function tryDropMarker(dbPath: string): void {
  try { dropResetMarker(dbPath); } catch { /* see above */ }
}

/** Which reset the file began with; undefined for none, and for a file that cannot be read (the reset or the boot then says why). */
function lastResetId(dbPath: string): string | undefined {
  try {
    const db = new Database(dbPath, { fileMustExist: true });
    try {
      return (db.prepare("SELECT value FROM server_settings WHERE key = ?").get(LAST_RESET_KEY) as { value: string } | undefined)?.value;
    } finally {
      db.close();
    }
  } catch {
    return undefined;
  }
}

async function notInUse(dbPath: string, wait: (ms: number) => Promise<void>): Promise<void> {
  for (let n = 1; ; n++) {
    try {
      return playersStopped(dbPath);
    } catch (err) {
      if (n >= BUSY_TRIES) throw err;
      await wait(BUSY_WAIT_MS);
    }
  }
}

/** The console's list of sysop actions says why nothing was reset. */
function recordFailure(dbPath: string, error: string): void {
  if (!existsSync(dbPath)) return; // opening it would make an empty one
  try {
    const db = new PlayerDatabase(dbPath);
    try { db.adminCommands.recordAdminAction(RESET_ACTION, "", RESET_FAILED + error); } finally { db.close(); }
  } catch { /* players.db itself is failing: the boot's log line has the reason */ }
}
