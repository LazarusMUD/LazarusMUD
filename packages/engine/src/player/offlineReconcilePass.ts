import Database from "better-sqlite3";
import {
  RECONCILE_FIELD_COLUMNS,
  reconcileFieldValues,
  rowToPlayer,
  selectAllPlayerRows,
  type PlayerDatabase,
  type PlayerRow,
} from "../data/database.js";
import type { GameData } from "../types/templates.js";
import { reconcileDataFrom, reconcileSave, reconcileView, type ContentReconcileChange, type ReconcileData, type ReconcileView } from "./contentReconcile.js";

/*
 * A publish's offline save reconcile, off the tick (ADR-0034 Perf part D; SYS-platform-beta/editor-offline-reconcile-off-tick).
 *
 * The live apply's step 6 used to rewrite every offline save holding a record the publish deleted on the tick thread
 * (`reconcileOfflineSaves`), ~17 us per saved character. Now, after the commit and the apply, the tick only builds the job
 * (`offlineReconcileJob`: the post-apply reconcile view, the players online now, the players.db path) and starts the save
 * barrier; the publish worker runs this pass on its own read-write connection:
 *
 *  1. one read of every row (the barrier settled first, so every save queued at the drain is on disk);
 *  2. `reconcileSave` on each row not online at the drain; only a changed row is kept, with its columns as read;
 *  3. writes in transactions of `BATCH` rows, each UPDATE a compare-and-swap: it writes only if every reconciled column
 *     still IS what was read (IS, not =: content_revision and other columns can be NULL). A miss (a login reconciled it,
 *     a save rewrote it, the character was deleted) re-reads that row once, inside the same write transaction, and
 *     reconciles what it finds. The transaction holds the write lock, so no writer can come between that re-read and its
 *     write: the second try cannot miss (a row gone or already reconciled is simply not written).
 *
 * Every write is a whole row's reconciled columns in one statement, and `reconcileSave` is idempotent, so a pass that stops
 * part-way (process death, an error) leaves each row either reconciled or as it was: a login reconciles what is left.
 */

/** Rows per write transaction: the longest any other writer (the save writer, a login's reconcile) waits for the lock. */
export const OFFLINE_RECONCILE_BATCH = 100;

/** The pass's input, built on the tick after the apply. Plain data: it crosses to the publish worker. */
export interface OfflineReconcileJob {
  playersDb: string;
  /** The reconcile view after the apply (`reconcileView`): what a login now reconciles against. */
  view: ReconcileView | null;
  /** The players online at the drain: the apply's step 7 reconciled them, and their own saves carry it. */
  skip: number[];
}

export interface OfflineReconcileResult {
  changed: { player: string; changes: ContentReconcileChange[] }[];
  /** Rows written (first try or after the re-read). */
  written: number;
  /** Rows whose first compare-and-swap missed (a writer changed them after the read) and were re-read. */
  reread: number;
  /** Rows read. */
  rows: number;
  /** The longest one write transaction held the lock, ms. */
  maxHoldMs: number;
}

/**
 * Test seams: `beforeBatch` runs before each write transaction (outside it), with the ids it will write. Host timing: `now`
 * (ms) times `maxHoldMs`; the caller passes the host clock (this is a game folder: no ambient clock here), else it stays 0.
 */
export interface OfflineReconcileHooks {
  beforeBatch?(ids: readonly number[]): void;
  now?(): number;
}

/**
 * The tick's side, after the apply: the job, or null when there is no file DB for a worker to open (`:memory:`; tests and
 * tools only, which keep the inline `reconcileOfflineSaves`).
 */
export function offlineReconcileJob(db: PlayerDatabase, gameData: GameData, online: readonly number[]): OfflineReconcileJob | null {
  if (db.path === "" || db.path === ":memory:") return null;
  return { playersDb: db.path, view: reconcileView(gameData), skip: [...online] };
}

/** Runs the pass on its own connection to the job's players.db (the publish worker). */
export function runOfflineReconcile(job: OfflineReconcileJob, hooks: OfflineReconcileHooks = {}): OfflineReconcileResult {
  const conn = new Database(job.playersDb, { fileMustExist: true });
  try {
    conn.pragma("busy_timeout = 5000");
    return reconcileOfflineRows(conn, reconcileDataFrom(job.view), new Set(job.skip), hooks);
  } finally {
    conn.close();
  }
}

type Cols = Record<(typeof RECONCILE_FIELD_COLUMNS)[number], unknown>;
const asRead = (row: PlayerRow): Cols =>
  Object.fromEntries(RECONCILE_FIELD_COLUMNS.map((c) => [c, (row as unknown as Record<string, unknown>)[c] ?? null])) as Cols;

/** The pass over any connection to players.db (see the file comment). */
export function reconcileOfflineRows(
  conn: Database.Database,
  data: ReconcileData,
  skip: ReadonlySet<number>,
  hooks: OfflineReconcileHooks = {},
): OfflineReconcileResult {
  const cas = conn.prepare(
    `UPDATE players SET ${RECONCILE_FIELD_COLUMNS.map((c) => `${c} = @n_${c}`).join(", ")}
     WHERE id = @id AND ${RECONCILE_FIELD_COLUMNS.map((c) => `${c} IS @o_${c}`).join(" AND ")}`,
  );
  const byId = conn.prepare("SELECT * FROM players WHERE id = ?");
  const params = (id: number, before: Cols, after: Cols) => {
    const p: Record<string, unknown> = { id };
    for (const c of RECONCILE_FIELD_COLUMNS) {
      p[`o_${c}`] = before[c];
      p[`n_${c}`] = after[c];
    }
    return p;
  };

  // 1-2. One read, reconciled in memory; only changed rows are kept, with their columns as read.
  const rows = conn.transaction(() => selectAllPlayerRows(conn))();
  const todo: { id: number; name: string; before: Cols; after: Cols; changes: ContentReconcileChange[] }[] = [];
  for (const row of rows) {
    if (skip.has(row.id)) continue;
    const p = rowToPlayer(row);
    const changes = reconcileSave(p, data);
    if (!changes.length) continue;
    todo.push({ id: row.id, name: p.name, before: asRead(row), after: reconcileFieldValues(p), changes });
  }

  // 3. Compare-and-swap writes, BATCH rows per transaction; a miss is re-read once.
  const out: OfflineReconcileResult = { changed: [], written: 0, reread: 0, rows: rows.length, maxHoldMs: 0 };
  const retry = (id: number): void => {
    out.reread++;
    const row = byId.get(id) as PlayerRow | undefined;
    if (!row) return; // deleted under the pass: nothing to reconcile
    const p = rowToPlayer(row);
    const changes = reconcileSave(p, data);
    if (!changes.length) return; // a login (or another pass) already reconciled it
    // Under the transaction's write lock: nothing wrote the row since the line above.
    if (!cas.run(params(id, asRead(row), reconcileFieldValues(p))).changes) throw new Error(`player ${id} changed under the write lock`);
    out.written++;
    out.changed.push({ player: p.name, changes });
  };
  for (let i = 0; i < todo.length; i += OFFLINE_RECONCILE_BATCH) {
    const batch = todo.slice(i, i + OFFLINE_RECONCILE_BATCH);
    hooks.beforeBatch?.(batch.map((t) => t.id));
    const started = hooks.now?.() ?? 0;
    conn.transaction(() => {
      for (const t of batch) {
        if (cas.run(params(t.id, t.before, t.after)).changes) {
          out.written++;
          out.changed.push({ player: t.name, changes: t.changes });
        } else retry(t.id);
      }
    }).immediate();
    out.maxHoldMs = Math.max(out.maxHoldMs, (hooks.now?.() ?? 0) - started);
  }
  return out;
}
