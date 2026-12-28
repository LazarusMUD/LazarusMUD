/**
 * The write half of a character save (SYS-platform-beta/save-writer-background, plan edge-and-load §11). The tick thread takes
 * a `PlayerSnapshot` at the moment of the save (`PlayerDatabase.snapshotPlayer`); this module writes snapshots, on the main
 * connection (`InlineSaveWriter`) or on the save worker's own connection (`saveWriterWorker.ts`). It imports only what the
 * worker can load: no logging, no game modules beyond the visited-rooms bit set.
 */
import type Database from "better-sqlite3";
import { VisitedRooms } from "../player/visitedRooms.js";

/** One character's saved image, taken on the tick thread: plain data, so it can cross to the worker. */
export interface PlayerSnapshot {
  id: number;
  /** For the `save_failed` log line only. */
  name: string;
  /** `PLAYER_UPDATE_SQL`'s named parameters (the JSON columns already strings). */
  row: Record<string, string | number | null>;
  /** The visited rooms' saved form when they grew since the last save, with the snapshot's time; else null. */
  visited: { rooms: Record<string, string>; at: string } | null;
}

/**
 * A group of snapshots written as one transaction, in order. `seq` counts up from 1 per PlayerDatabase; `run` names that
 * PlayerDatabase open, so a batch is known by (run, seq) across reopens (`save_batch_applied`).
 */
export interface SaveBatch {
  run: string;
  seq: number;
  rows: PlayerSnapshot[];
}

/**
 * The save worker's shared counters (an Int32Array on a SharedArrayBuffer): the last acked batch, "the worker exited", and
 * "the worker's connection is closed" (SYS-platform-beta/restore-chain-wal-flaky).
 */
export const ACK_SEQ = 0;
export const ACK_EXITED = 1;
export const ACK_CLOSED = 2;
export const ACK_SLOTS = 3;

/** A row the writer could not write (the batch's other rows are still written). */
export interface SaveFailure {
  id: number;
  name: string;
  error: string;
}

/** The whole-row save. `updated_at` is SQLite's time at the write (a host fact; the bots governor reads it by day). */
export const PLAYER_UPDATE_SQL = `
      UPDATE players SET
        gender = @gender,
        level = @level, xp = @xp, xp_split = @xp_split, xp_overflow = @xp_overflow,
        str = @str, int = @int, wil = @wil, hea = @hea, agi = @agi, chr = @chr,
        cur_str = @cur_str, cur_int = @cur_int, cur_wil = @cur_wil, cur_hea = @cur_hea, cur_agi = @cur_agi, cur_chr = @cur_chr,
        hp = @hp, ma = @ma, sp = @sp,
        alignment = @alignment, evil_points = @evil_points, evil_warnings = @evil_warnings, chat_prefs = @chat_prefs,
        pref_bits = @pref_bits, max_pages = @max_pages, max_gossip = @max_gossip, max_auction = @max_auction,
        messages_level = @messages_level, palette = @palette, broadcast_channel = @broadcast_channel, statline_mode = @statline_mode,
        lawful = @lawful, hung_up = @hung_up, drag_slot_stale = @drag_slot_stale,
        half_minutes = @half_minutes, lifetime_minutes = @lifetime_minutes, evil_gained = @evil_gained, gang_items_gone = @gang_items_gone, gang = @gang, gang_bits = @gang_bits, lives = @lives,
        initial_hp_modifier = @initial_hp_modifier,
        stat_points_remaining = @stat_points_remaining,
        max_hp = @max_hp, max_sp = @max_sp,
        room_map = @room_map, room_x = @room_x, room_y = @room_y, room_z = @room_z,
        copper = @copper, silver = @silver, gold = @gold, platinum = @platinum, runic = @runic,
        inventory = @inventory, key_ring = @key_ring, equipment = @equipment, weapon = @weapon,
        spellbook = @spellbook, attack_type = @attack_type, light_slot = @light_slot, light_value = @light_value, no_topten = @no_topten, hidden = @hidden, immortal = @immortal,
        suicide_password = @suicide_password,
        custom_statline = @custom_statline,
        ability_grants = @ability_grants,
        room_history = @room_history,
        active_spells = @active_spells,
        poison = @poison,
        arena_hp = @arena_hp,
        content_revision = @content_revision,
        hair_length = @hair_length,
        hair_color = @hair_color,
        eye_color = @eye_color,
        updated_at = datetime('now')
      WHERE id = @id
    `;

/** The pragmas every connection to the player DB sets (PlayerDatabase's constructor and the save worker). */
export function applyConnectionPragmas(db: Database.Database): void {
  // SYS-platform-beta/players-db-wal-mode (owner s554): WAL + synchronous NORMAL. A commit appends to players.db-wal with no
  // fsync; the checkpoint syncs. A process crash loses nothing committed; a power cut can lose the last commits, never the
  // file. wal_autocheckpoint keeps SQLite's 1000 pages. journal_size_limit trims the -wal back to 64 MiB after a checkpoint
  // that a long backup held up made it grow. The mode is stored in the file: every backup copy is set back to DELETE
  // (platform/backups.ts `toRollbackJournal`), so a copy opens read-only with no sidecar.
  db.pragma("journal_mode = WAL");
  db.pragma("synchronous = NORMAL");
  db.pragma("journal_size_limit = 67108864");
  db.pragma("foreign_keys = ON");
  // The admin CLI and the save worker may write while the server runs; wait for the lock instead of failing.
  db.pragma("busy_timeout = 5000");
}

export interface SaveStatements {
  db: Database.Database;
  update: Database.Statement;
  visitedGet: Database.Statement;
  visitedPut: Database.Statement;
  appliedGet: Database.Statement;
  appliedPut: Database.Statement;
}

export function prepareSaveStatements(db: Database.Database): SaveStatements {
  return {
    db,
    update: db.prepare(PLAYER_UPDATE_SQL),
    visitedGet: db.prepare("SELECT rooms FROM player_visited WHERE player_id = ?"),
    visitedPut: db.prepare(
      // Only for a saved character: a deleted one's record can still be saved (a no-op UPDATE) and must not trip the key.
      `INSERT INTO player_visited (player_id, rooms, updated_at) SELECT ?, ?, ? WHERE EXISTS (SELECT 1 FROM players WHERE id = ?)
         ON CONFLICT(player_id) DO UPDATE SET rooms = excluded.rooms, updated_at = excluded.updated_at`,
    ),
    appliedGet: db.prepare("SELECT run, seq, failed FROM save_batch_applied WHERE id = 1"),
    appliedPut: db.prepare(
      `INSERT INTO save_batch_applied (id, run, seq, failed) VALUES (1, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET run = excluded.run, seq = excluded.seq, failed = excluded.failed`,
    ),
  };
}

/**
 * Write one snapshot: the visited rooms first (ORed into what is on disk, so a set that was never given the saved rooms adds
 * its own without losing the rest), then the row. Throws what the statements throw.
 */
export function writeSnapshot(st: SaveStatements, s: PlayerSnapshot): void {
  if (s.visited) {
    const v = new VisitedRooms();
    v.merge(s.visited.rooms);
    const r = st.visitedGet.get(s.id) as { rooms: string } | undefined;
    if (r) v.merge(VisitedRooms.decode(r.rooms).encode());
    st.visitedPut.run(s.id, JSON.stringify(v.encode()), s.visited.at, s.id);
  }
  st.update.run(s.row);
}

/**
 * Write a batch as one transaction (one commit, one append to the -wal). A row that throws is reported and
 * the rest are still written, as the periodic save pass always did. `beforeRow` is the crash-injection test's hook.
 * SYS-platform-beta/save-writer-resend-idempotence: the batch's (run, seq) and its failures are recorded in the same
 * transaction. A batch already recorded (a writer died after its COMMIT, before its ack, and the batch was resent to the next
 * worker or written inline) is not written again: its first write's failures are returned, so those rows are re-dirtied once.
 */
export function writeBatch(st: SaveStatements, batch: SaveBatch, beforeRow?: (i: number) => void): SaveFailure[] {
  let failed: SaveFailure[] = [];
  // IMMEDIATE: the write lock is taken at BEGIN, waiting (busy_timeout) for the game thread's own writes; a plain BEGIN
  // would read first (the visited row) and then fail at once with SQLITE_BUSY if the game thread was writing.
  st.db.transaction(() => {
    const done = st.appliedGet.get() as { run: string; seq: number; failed: string } | undefined;
    if (done && done.run === batch.run && done.seq >= batch.seq) {
      failed = done.seq === batch.seq ? (JSON.parse(done.failed) as SaveFailure[]) : [];
      return;
    }
    batch.rows.forEach((s, i) => {
      beforeRow?.(i);
      try {
        writeSnapshot(st, s);
      } catch (err) {
        failed.push({ id: s.id, name: s.name, error: err instanceof Error ? err.message : String(err) });
      }
    });
    st.appliedPut.run(batch.run, batch.seq, JSON.stringify(failed));
  }).immediate();
  return failed;
}

/**
 * SYS-platform-beta/vps-engine-cpu-episodes: a batch's size for the metrics window: rows, the row images' text in bytes
 * (string columns at their length, numbers at 8), and of that the visited-rooms text (a grown map is rewritten whole).
 */
export function saveBatchSize(batch: SaveBatch): { rows: number; bytes: number; visitedBytes: number } {
  let bytes = 0, visitedBytes = 0;
  for (const s of batch.rows) {
    for (const v of Object.values(s.row)) bytes += typeof v === "string" ? v.length : 8;
    if (s.visited) for (const r of Object.values(s.visited.rooms)) visitedBytes += r.length;
  }
  return { rows: batch.rows.length, bytes: bytes + visitedBytes, visitedBytes };
}
