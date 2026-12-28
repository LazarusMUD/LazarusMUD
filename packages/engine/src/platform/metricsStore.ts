// SYS-platform-beta/metrics-collect (mmud/docs/ideas/server-metrics.md §3): metrics.db, a SQLite file beside the game
// database, so metric writes never contend with game saves. One row per series per window at three resolutions:
// 10 s (kept 48 hours), 1 minute (30 days), 1 hour (forever). Losing the file loses only history; the engine recreates it.
// Host facts on the wall clock (ADR-0021: no game effect), injectable for tests.
import Database from "better-sqlite3";
import type { WindowStat } from "@lazarus/protocol/metrics";

export const RES_10S = 10;
export const RES_1M = 60;
export const RES_1H = 3600;
const KEEP_SEC: Record<number, number> = { [RES_10S]: 48 * 3600, [RES_1M]: 30 * 86400 };

/** A stored point: `ts` is the window start in epoch seconds. Counters: read `sum`; timed values and gauges: `avg`/`max`/`p99`. */
export interface MetricPoint {
  ts: number;
  min: number;
  avg: number;
  max: number;
  p99: number;
  sum: number;
  n: number;
}

export class MetricsStore {
  private readonly db: Database.Database;
  private readonly insert: Database.Statement;

  constructor(path: string) {
    this.db = new Database(path);
    // No WAL: a small file written every 10 s, and no -wal sidecar to lose (capture-playbook §7).
    this.db.pragma("journal_mode = DELETE");
    this.db.pragma("synchronous = NORMAL");
    this.db.exec(`CREATE TABLE IF NOT EXISTS metric (
      res INTEGER NOT NULL, ts INTEGER NOT NULL, series TEXT NOT NULL,
      min REAL NOT NULL, avg REAL NOT NULL, max REAL NOT NULL, p99 REAL NOT NULL, sum REAL NOT NULL, n INTEGER NOT NULL,
      PRIMARY KEY (res, series, ts)) WITHOUT ROWID`);
    this.insert = this.db.prepare(
      `INSERT OR REPLACE INTO metric (res, ts, series, min, avg, max, p99, sum, n)
       VALUES (@res, @ts, @series, @min, @avg, @max, @p99, @sum, @n)`,
    );
  }

  /** One 10 s window. `windowStartSec` is aligned down to 10 s. */
  writeWindow(windowStartSec: number, stats: readonly WindowStat[]): void {
    const ts = Math.floor(windowStartSec / RES_10S) * RES_10S;
    this.db.transaction(() => {
      for (const s of stats) this.insert.run({ res: RES_10S, ts, ...s });
    })();
  }

  /**
   * Rolls 10 s rows up into minutes and minutes into hours for every bucket that has finished by `nowSec`, then drops rows
   * past their keep time. Buckets are recomputed over a look-back (3 h of minutes, 3 days of hours), so a run that was missed
   * (the engine was down, the hourly timer slipped) is caught up and a re-run changes nothing.
   * The p99 of a rolled-up bucket is the highest p99 of its parts: never lower than the true p99.
   */
  downsample(nowSec: number): void {
    const rollUp = (from: number, to: number, lookBack: number): void => {
      const end = Math.floor(nowSec / to) * to;
      // `to` is written into the SQL: a bound JS number is a REAL, and `ts / 60.0` would not bucket.
      this.db.prepare(
        `INSERT OR REPLACE INTO metric (res, ts, series, min, avg, max, p99, sum, n)
         SELECT ${to}, (ts / ${to}) * ${to}, series, MIN(min), SUM(avg * n) / SUM(n), MAX(max), MAX(p99), SUM(sum), SUM(n)
         FROM metric WHERE res = ? AND ts >= ? AND ts < ? GROUP BY (ts / ${to}), series`,
      ).run(from, end - lookBack, end);
    };
    this.db.transaction(() => {
      rollUp(RES_10S, RES_1M, 3 * 3600);
      rollUp(RES_1M, RES_1H, 3 * 86400);
      for (const [res, keep] of Object.entries(KEEP_SEC)) {
        this.db.prepare(`DELETE FROM metric WHERE res = ? AND ts < ?`).run(Number(res), nowSec - keep);
      }
    })();
  }

  /** The resolution a chart of this span reads: 10 s up to 6 hours, minutes up to 14 days, hours past that. */
  static resolutionFor(spanSec: number): number {
    if (spanSec <= 6 * 3600) return RES_10S;
    if (spanSec <= 14 * 86400) return RES_1M;
    return RES_1H;
  }

  /** One series between two times (epoch seconds, `to` exclusive), oldest first; `res` defaults to `resolutionFor`. */
  query(series: string, fromSec: number, toSec: number, res = MetricsStore.resolutionFor(toSec - fromSec)): MetricPoint[] {
    return this.db.prepare(
      `SELECT ts, min, avg, max, p99, sum, n FROM metric WHERE res = ? AND series = ? AND ts >= ? AND ts < ? ORDER BY ts`,
    ).all(res, series, fromSec, toSec) as MetricPoint[];
  }

  /** The series names stored at a resolution (the console's chart list). */
  seriesNames(res = RES_10S): string[] {
    return (this.db.prepare(`SELECT DISTINCT series FROM metric WHERE res = ? ORDER BY series`).all(res) as { series: string }[])
      .map((r) => r.series);
  }

  /** The oldest stored time at any resolution (the "all" range's start), or null when the file is empty. */
  oldest(): number | null {
    const r = this.db.prepare(`SELECT MIN(ts) AS ts FROM metric`).get() as { ts: number | null };
    return r.ts;
  }

  close(): void {
    this.db.close();
  }
}
