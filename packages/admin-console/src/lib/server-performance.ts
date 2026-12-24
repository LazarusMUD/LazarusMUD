// SYS-platform-beta/metrics-console (mmud/docs/ideas/server-metrics.md §6): Server › Performance and the Overview Game
// speed tile. The engine's `metrics chart <range>` and `metrics speed` (platform/metricsReport.ts) send the numbers; this
// file turns them into chart rows and plain words. No metric names reach the screen.
import { cliAs } from "./api";
import { arrOf, either, isNum, isStr, lit, nul, optNul, shape, type Guard } from "./reply";
import type { TileView } from "./players-overview";

export const RANGE_TABS = [
  { slug: "1h", title: "Hour" },
  { slug: "24h", title: "Day" },
  { slug: "7d", title: "Week" },
  { slug: "30d", title: "Month" },
  { slug: "all", title: "All" },
] as const;
export type RangeSlug = (typeof RANGE_TABS)[number]["slug"];

export interface ChartData { key: string; points: [number, number, number | null][] }
export interface ChartReport { range: RangeSlug; from: number; to: number; step: number; charts: ChartData[]; gaps: { from: number; to: number }[] }
/** `off`: metrics.db is not there (collection is switched off, or the server has not run yet). */
export type ChartReply = ChartReport | { range: RangeSlug; off: true };
/** SYS-platform-beta/lag-meter: now against this server's learned usual (owner s438), and 24 h at 15-minute steps. */
export interface LagView {
  nowMs: number | null;
  usualMs: number | null;
  state: "normal" | "slower" | "much-slower" | "learning" | "no-data";
  learnedHours: number;
  spark: [number, number][];
}
export interface SpeedSummary { tickP99: number | null; tickMax: number | null; state: "smooth" | "slow" | "very-slow" | "no-data"; lag?: LagView | null }

const pair: Guard<[number, number]> = (v): v is [number, number] => Array.isArray(v) && v.length === 2 && isNum(v[0]) && isNum(v[1]);
const point: Guard<[number, number, number | null]> = (v): v is [number, number, number | null] =>
  Array.isArray(v) && v.length === 3 && isNum(v[0]) && isNum(v[1]) && nul(isNum)(v[2]);
const isRange: Guard<RangeSlug> = lit("1h", "24h", "7d", "30d", "all");
const isChartReply: Guard<ChartReply> = either(
  shape({
    range: isRange, from: isNum, to: isNum, step: isNum,
    charts: arrOf(shape({ key: isStr, points: arrOf(point) })), gaps: arrOf(shape({ from: isNum, to: isNum })),
  }),
  shape({ range: isRange, off: lit(true) }),
);
const isLagView: Guard<LagView> = shape({
  nowMs: nul(isNum), usualMs: nul(isNum), state: lit("normal", "slower", "much-slower", "learning", "no-data"), learnedHours: isNum, spark: arrOf(pair),
});
const isSpeedSummary: Guard<SpeedSummary> = shape({
  tickP99: nul(isNum), tickMax: nul(isNum), state: lit("smooth", "slow", "very-slow", "no-data"), lag: optNul(isLagView),
});
export const loadCharts = (range: RangeSlug) => cliAs(isChartReply, "metrics", "chart", range);
export const loadSpeed = () => cliAs(isSpeedSummary, "metrics", "speed");

/** A chart's words and number format, in page order. `band` names the shaded area when the chart has one. */
export interface ChartMeta { key: string; title: string; unit: string; line: string; band?: string; fmt: (v: number) => string }
const ms = (v: number) => (v >= 1000 ? `${(v / 1000).toFixed(1)} s` : `${Math.round(v)} ms`);
export const CHART_META: ChartMeta[] = [
  { key: "tick", title: "Game Speed", unit: "ms", line: "slow beats", band: "slowest beat", fmt: ms },
  { key: "stall", title: "Pauses", unit: "ms", line: "long pauses", band: "longest pause", fmt: ms },
  { key: "players", title: "Players Online", unit: "", line: "average", band: "most", fmt: (v) => String(Math.round(v)) },
  { key: "cpu", title: "CPU", unit: "%", line: "average", band: "busiest", fmt: (v) => `${Math.round(v)}%` },
  { key: "memory", title: "Memory", unit: "MB", line: "average", band: "most", fmt: (v) => `${Math.round(v)} MB` },
  { key: "save", title: "Save Time", unit: "ms", line: "slow saves", band: "slowest save", fmt: ms },
  { key: "errors", title: "Errors", unit: "", line: "errors", fmt: (v) => String(Math.round(v)) },
  { key: "lag", title: "Connection Lag", unit: "ms", line: "middle player", band: "slowest 1 in 20", fmt: ms },
];

/**
 * uPlot's columns: times, the band (or nulls) and the line. A null row is put after any point followed by a hole of more
 * than three steps, so the chart draws a break where the server was down instead of a straight line across it.
 */
export function plotData(points: ChartData["points"], step: number): [number[], (number | null)[], (number | null)[]] {
  const xs: number[] = [], band: (number | null)[] = [], line: (number | null)[] = [];
  points.forEach(([t, v, b], i) => {
    xs.push(t); line.push(v); band.push(b);
    const next = points[i + 1];
    if (next && next[0] - t > step * 3) { xs.push(t + step); line.push(null); band.push(null); }
  });
  return [xs, band, line];
}

/** The newest value of a chart's line, or null with no points. */
export const latest = (c: ChartData | undefined): number | null => c?.points.at(-1)?.[1] ?? null;

/** The Overview tile. Amber from 250 ms (a beat that uses a quarter of its second), red from 750 ms. */
export function speedTile(s: SpeedSummary | null, failed: boolean): TileView {
  if (!s) return { value: failed ? "?" : "…", sub: failed ? "could not read" : "" };
  if (s.state === "no-data") return { value: "No data yet", sub: "the game server records it every 10 seconds" };
  const sub = `In the last 5 minutes, 99 in 100 beats of the game (its once-a-second update) took under ${ms(s.tickP99 ?? 0)}`;
  if (s.state === "smooth") return { value: "Smooth", sub, tone: "ok" };
  if (s.state === "slow") return { value: "Slow", sub, tone: "warn" };
  return { value: "Very slow", sub, tone: "bad" };
}

/** Hours the lag baseline needs (the engine's LAG_LEARN_HOURS). */
export const LAG_LEARN_HOURS = 6;

/** The Overview Connection lag tile: the middle player's lag now, beside this server's usual. */
export function lagTile(v: LagView | null | undefined, failed: boolean): TileView {
  if (v === undefined) return { value: failed ? "?" : "…", sub: failed ? "could not read" : "" };
  if (v === null || v.state === "no-data" || v.nowMs === null) return { value: "Nobody online", sub: "nothing to measure" };
  const now = ms(v.nowMs);
  if (v.state === "learning") return { value: now, sub: `Learning what is usual: ${v.learnedHours} of ${LAG_LEARN_HOURS} hours` };
  const sub = `usual ${ms(v.usualMs ?? 0)}`;
  if (v.state === "normal") return { value: now, sub: `Normal, ${sub}`, tone: "ok" };
  if (v.state === "slower") return { value: now, sub: `Slower than usual, ${sub}`, tone: "warn" };
  return { value: now, sub: `Much slower, ${sub}`, tone: "bad" };
}

/** The tile's small chart: an SVG path over a 100 x 24 box, or "" with fewer than two points. */
export function sparkPath(points: readonly [number, number][]): string {
  if (points.length < 2) return "";
  const t0 = points[0]![0], t1 = points[points.length - 1]![0];
  const top = Math.max(...points.map((p) => p[1]), 1);
  return points.map(([t, v], i) => `${i ? "L" : "M"}${(((t - t0) / Math.max(t1 - t0, 1)) * 100).toFixed(1)} ${(23 - (v / top) * 22).toFixed(1)}`).join(" ");
}
