// SYS-platform-beta/metrics-console (mmud/docs/ideas/server-metrics.md §6): what the console's Server › Performance page
// and the Overview "Game speed" tile read from metrics.db, in one CLI call (`metrics chart <range>`, `metrics speed`).
// Host facts on the wall clock (ADR-0021: no game effect); `nowSec` is injected.
import { existsSync } from "node:fs";
import { MetricsStore, RES_10S, RES_1H, RES_1M, type MetricPoint } from "./metricsStore.js";

/** The page's range picker. `all` starts at the oldest hour stored. */
export const RANGES = { "1h": 3600, "24h": 86400, "7d": 7 * 86400, "30d": 30 * 86400, all: 0 } as const;
export type RangeKey = keyof typeof RANGES;
export const isRange = (s: unknown): s is RangeKey => typeof s === "string" && Object.hasOwn(RANGES, s);

/** A chart: the series it reads and which field is its line (and its faint band, when it has one). */
export interface ChartSpec {
  key: string;
  series: string;
  line: "avg" | "p99" | "sum";
  band?: "max";
  /** The band's series when it is not `series` itself (lag: the median's line, the p95's band). */
  bandSeries?: string;
}

/** The charts, in page order. Lag joins when SYS-platform-beta/lag-meter stores its median. */
export const CHARTS: readonly ChartSpec[] = [
  { key: "tick", series: "tick_ms", line: "p99", band: "max" },
  { key: "stall", series: "loop_delay_ms", line: "p99", band: "max" },
  { key: "players", series: "players", line: "avg", band: "max" },
  { key: "cpu", series: "cpu_pct", line: "avg", band: "max" },
  { key: "memory", series: "rss_mb", line: "avg", band: "max" },
  { key: "save", series: "save_ms", line: "p99", band: "max" },
  { key: "errors", series: "errors", line: "sum" },
  { key: "lag", series: "lag_median_ms", line: "avg", band: "max", bandSeries: "lag_p95_ms" },
];

/** At most this many points per chart: a wider span is merged into larger buckets before it leaves the server. */
// cap: input metrics points per report
export const MAX_POINTS = 600;

/** Merges stored points into buckets of `bucketSec` (aligned down), the same rules as the store's roll-up. */
export function mergePoints(points: readonly MetricPoint[], bucketSec: number): MetricPoint[] {
  const out: MetricPoint[] = [];
  for (const p of points) {
    const ts = Math.floor(p.ts / bucketSec) * bucketSec;
    const last = out[out.length - 1];
    if (!last || last.ts !== ts) {
      out.push({ ...p, ts });
      continue;
    }
    const n = last.n + p.n;
    last.avg = n > 0 ? (last.avg * last.n + p.avg * p.n) / n : last.avg;
    last.min = Math.min(last.min, p.min);
    last.max = Math.max(last.max, p.max);
    last.p99 = Math.max(last.p99, p.p99);
    last.sum += p.sum;
    last.n = n;
  }
  return out;
}

/**
 * One series over [from, to) at `res`, with the time after the last row of that resolution filled from the finer ones: the
 * roll-up runs hourly, so without this a 24 h chart would miss up to the last hour.
 */
export function readSeries(store: MetricsStore, series: string, from: number, to: number, res: number): MetricPoint[] {
  const tiers = [RES_1H, RES_1M, RES_10S].filter((r) => r <= res);
  const out: MetricPoint[] = [];
  let start = from;
  for (const r of tiers) {
    const rows = store.query(series, start, to, r);
    out.push(...rows);
    const last = rows[rows.length - 1];
    if (last) start = last.ts + r;
  }
  return out;
}

/** A chart's data: `[ts, line, band|null]` per bucket, oldest first. A bucket with no row is absent (the page draws a gap). */
export interface ChartData {
  key: string;
  points: [number, number, number | null][];
}

export interface ChartReport {
  range: RangeKey;
  from: number;
  to: number;
  /** Seconds per point. */
  step: number;
  charts: ChartData[];
  /** Spans with no data inside the range (the server or the collector was down), oldest first. */
  gaps: { from: number; to: number }[];
}

/** Every chart over a range, at most MAX_POINTS each. */
export function chartReport(store: MetricsStore, range: RangeKey, nowSec: number): ChartReport {
  const to = nowSec;
  let from = to - RANGES[range];
  if (range === "all") {
    const oldest = store.oldest();
    from = oldest ?? to - 3600;
  }
  const span = Math.max(to - from, RES_10S);
  const res = MetricsStore.resolutionFor(span);
  const step = Math.max(res, Math.ceil(span / MAX_POINTS / res) * res);
  const charts = CHARTS.map((c) => {
    const merged = mergePoints(readSeries(store, c.series, from, to, res), step);
    const band = c.bandSeries ? new Map(mergePoints(readSeries(store, c.bandSeries, from, to, res), step).map((p) => [p.ts, p])) : null;
    return {
      key: c.key,
      points: merged.map((p): [number, number, number | null] => {
        const b = band ? band.get(p.ts) : p;
        return [p.ts, round(p[c.line]), c.band && b ? round(b[c.band]) : null];
      }),
    };
  });
  // Gaps from the tick series: the game loop writes a row every window while the server runs.
  const tick = mergePoints(readSeries(store, "tick_ms", from, to, res), res);
  return { range, from, to, step, charts, gaps: findGaps(tick.map((p) => p.ts), res) };
}

/** Spans longer than three steps with no row between two rows (the server or the collector was down), oldest first. */
export function findGaps(times: readonly number[], res: number): { from: number; to: number }[] {
  const gaps: { from: number; to: number }[] = [];
  for (let i = 1; i < times.length; i++) {
    if (times[i]! - times[i - 1]! > res * 3) gaps.push({ from: times[i - 1]! + res, to: times[i]! });
  }
  return gaps;
}

/** The Overview tile: the worst tick p99 over the last 5 minutes. `null` when nothing was stored in that time. */
export interface SpeedSummary {
  tickP99: number | null;
  tickMax: number | null;
  /** smooth under 250 ms, slow from 250 ms, very slow from 750 ms (a 1 s tick is the game's own beat). */
  state: "smooth" | "slow" | "very-slow" | "no-data";
}

// cap: engineering slow-tick report threshold
export const SLOW_TICK_MS = 250;
// cap: engineering very-slow-tick report threshold
export const VERY_SLOW_TICK_MS = 750;

export function speedSummary(store: MetricsStore, nowSec: number): SpeedSummary {
  const pts = store.query("tick_ms", nowSec - 300, nowSec + 1, RES_10S);
  if (pts.length === 0) return { tickP99: null, tickMax: null, state: "no-data" };
  const p99 = Math.max(...pts.map((p) => p.p99));
  const max = Math.max(...pts.map((p) => p.max));
  const state = p99 >= VERY_SLOW_TICK_MS ? "very-slow" : p99 >= SLOW_TICK_MS ? "slow" : "smooth";
  return { tickP99: round(p99), tickMax: round(max), state };
}

/**
 * SYS-platform-beta/lag-meter, owner s438: lag is judged against this server's own normal, never fixed lines. "Usual" is
 * the median of the per-minute overall median over the last 7 days, leaving out the last hour (so a slow spell does not
 * teach itself as normal). It needs LAG_LEARN_HOURS of minutes first; until then the tile says it is learning.
 */
export const LAG_LEARN_HOURS = 6;
export interface LagView {
  /** Median round trip over the last 5 minutes, ms; null with nobody measured. */
  nowMs: number | null;
  usualMs: number | null;
  state: "normal" | "slower" | "much-slower" | "learning" | "no-data";
  /** Hours of lag learned so far (0 to LAG_LEARN_HOURS); full once learned. */
  learnedHours: number;
  /** The last 24 hours of the median at 15-minute steps, for the tile's small chart. */
  spark: [number, number][];
}

/** Slower than usual: over 1.5x and 30 ms more. Much slower: over 3x and 150 ms more. */
export function lagState(nowMs: number, usualMs: number): LagView["state"] {
  if (nowMs > usualMs * 3 && nowMs > usualMs + 150) return "much-slower";
  if (nowMs > usualMs * 1.5 && nowMs > usualMs + 30) return "slower";
  return "normal";
}

const median = (vs: number[]): number => {
  const s = [...vs].sort((a, b) => a - b);
  return s.length % 2 ? s[(s.length - 1) / 2]! : (s[s.length / 2 - 1]! + s[s.length / 2]!) / 2;
};

export function lagView(store: MetricsStore, nowSec: number): LagView {
  const recent = store.query("lag_median_ms", nowSec - 300, nowSec + 1, RES_10S).map((p) => p.avg);
  const learnFrom = nowSec - 7 * 86400, learnTo = nowSec - 3600;
  const minutes = mergePoints(readSeries(store, "lag_median_ms", learnFrom, learnTo, RES_1M), RES_1M).map((p) => p.avg);
  const learnedHours = Math.min(LAG_LEARN_HOURS, Math.floor(minutes.length / 60));
  const usualMs = learnedHours >= LAG_LEARN_HOURS ? round(median(minutes)) : null;
  const nowMs = recent.length ? round(median(recent)) : null;
  const spark = mergePoints(readSeries(store, "lag_median_ms", nowSec - 86400, nowSec + 1, RES_1M), 900).map((p): [number, number] => [p.ts, round(p.avg)]);
  const state = nowMs === null ? "no-data" : usualMs === null ? "learning" : lagState(nowMs, usualMs);
  return { nowMs, usualMs, state, learnedHours, spark };
}

/** Opens metrics.db beside the game database for a read, or null when it does not exist (collection off or not yet run). */
export function openMetricsFor(metricsPath: string): MetricsStore | null {
  return existsSync(metricsPath) ? new MetricsStore(metricsPath) : null;
}

const round = (v: number): number => Math.round(v * 10) / 10;

export { RES_10S, RES_1M, RES_1H };
