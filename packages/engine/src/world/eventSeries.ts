/**
 * SYS-platform-beta/console-events-recurring (owner picks s735: 1A weekly on ticked days, 2A a Repeat field in New event,
 * 3A one row per series, 4A edits start at the next run). A series is a live event (world/liveEvents.ts, ADR-0025) that
 * runs again every week on the days the operator ticked, at one start time in the server's zone (platform/serverZone.ts),
 * so 00:00 stays 00:00 across a clock change. Each run is an ordinary `live_events` row carrying the series id: the server
 * plans the next run as soon as the last one is over (or at once for a new series), so a restart never misses one, and
 * the running events, notices and boosts work exactly as for a one-off event.
 */
import { cleanBannerLabel, MAX_BANNER_LABEL } from "./operatorOptions.js";
import { checkEffects, type EventEffects, type EventSpec, MAX_EVENT_MINUTES, MINUTE_MS } from "./liveEvents.js";
import { wallClock, wallToMs } from "../platform/serverZone.js";

export interface EventSeries extends EventEffects {
  id: number;
  name: string;
  /** The weekdays it runs on: bit 0 = Sunday .. bit 6 = Saturday. */
  days: number;
  /** Start time: minutes after midnight in the server's zone (0..1439). */
  startMinute: number;
  /** How long each run lasts (1 minute to 30 days, and no longer than the gap to the next run). */
  minutes: number;
}

export const DAY_NAMES = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"] as const;
export const ALL_DAYS = 0x7f;

/** The ticked weekdays (0 = Sunday), in week order. */
export function dayList(days: number): number[] {
  return [0, 1, 2, 3, 4, 5, 6].filter((d) => days & (1 << d));
}

/** The console's request for a new or edited series. */
export interface SeriesSpec extends EventSpec {
  days?: unknown;
  startMinute?: unknown;
}

const unit = (n: number, word: string): string => `${n} ${word}${n === 1 ? "" : "s"}`;

/** "2 days", "1 day 12 hours", "36 hours" style length for a refusal (whole days, then hours, then minutes). */
function lengthWords(minutes: number): string {
  const d = Math.floor(minutes / 1440), h = Math.floor((minutes % 1440) / 60), m = minutes % 60;
  return [d && unit(d, "day"), h && unit(h, "hour"), m && unit(m, "minute")].filter(Boolean).join(" ");
}

/**
 * The shortest gap from one run's start to the next, in whole days (7 for one ticked day), with the two days that bound
 * it; the run must end by then. Counted on the calendar (a clock change is handled when a run is planned: its end is cut
 * to the next start).
 */
export function shortestGap(days: number): { days: number; from: number; to: number } {
  const list = dayList(days);
  let best = { days: 8, from: list[0], to: list[0] };
  list.forEach((d, i) => {
    const next = list[(i + 1) % list.length];
    const gap = list.length === 1 ? 7 : (next - d + 7) % 7;
    if (gap < best.days) best = { days: gap, from: d, to: next };
  });
  return best;
}

/** The refusal when a run would still be on when the next one starts, naming the gap; null when it fits. */
export function gapRefusal(days: number, minutes: number): string | null {
  const g = shortestGap(days);
  if (minutes <= g.days * 1440) return null;
  const span = g.from === g.to ? `${DAY_NAMES[g.from]} to the next ${DAY_NAMES[g.to]}` : `${DAY_NAMES[g.from]} to ${DAY_NAMES[g.to]}`;
  return `Each run must end before the next one starts. ${span} is ${unit(g.days, "day")}, but the event lasts ${lengthWords(minutes)}. Make it shorter or untick a day.`;
}

/** A checked series (no id yet), or the refusal in the console's words. */
export function checkSeriesSpec(spec: SeriesSpec): Omit<EventSeries, "id"> | { error: string } {
  const name = typeof spec.name === "string" ? cleanBannerLabel(spec.name) : null;
  if (name === null || name === "") return { error: `The event needs a name of 1 to ${MAX_BANNER_LABEL} characters.` };
  const effects = checkEffects(spec);
  if ("error" in effects) return effects;
  const raw = spec.days;
  if (!Array.isArray(raw) || raw.length === 0 || !raw.every((d) => Number.isInteger(d) && d >= 0 && d <= 6)) {
    return { error: "Tick at least one day for the event to repeat on." };
  }
  const days = (raw as number[]).reduce((m, d) => m | (1 << d), 0);
  const startMinute = spec.startMinute;
  if (typeof startMinute !== "number" || !Number.isInteger(startMinute) || startMinute < 0 || startMinute >= 1440) {
    return { error: "The start time must be a time of day, like 18:00." };
  }
  const minutes = spec.minutes;
  if (typeof minutes !== "number" || !Number.isInteger(minutes) || minutes < 1 || minutes > MAX_EVENT_MINUTES) {
    return { error: `The event must last 1 minute to ${MAX_EVENT_MINUTES / (24 * 60)} days.` };
  }
  const gap = gapRefusal(days, minutes);
  if (gap) return { error: gap };
  return { name, days, startMinute, minutes, ...effects };
}

/** The first start of the series at or after `from` (epoch ms), on the server's wall clock; null when no day is ticked. */
export function nextStart(s: Pick<EventSeries, "days" | "startMinute">, from: number): number | null {
  if (!(s.days & ALL_DAYS)) return null;
  const w = wallClock(from);
  // Yesterday too: a start late in the evening before a clock change can land on the wall date before `from`'s.
  for (let i = -1; i <= 8; i++) {
    const date = new Date(Date.UTC(w.year, w.month - 1, w.day + i));
    if (!(s.days & (1 << date.getUTCDay()))) continue;
    const t = wallToMs(date.getUTCFullYear(), date.getUTCMonth() + 1, date.getUTCDate(), Math.floor(s.startMinute / 60), s.startMinute % 60);
    if (t >= from) return t;
  }
  return null;
}

/**
 * The next run's window, starting at or after `from`: it lasts the series' length, cut short to end when the run after
 * it starts (a clock change can make one gap an hour shorter than the calendar says).
 */
export function nextRun(s: Pick<EventSeries, "days" | "startMinute" | "minutes">, from: number): { startAt: number; endAt: number } | null {
  const startAt = nextStart(s, from);
  if (startAt === null) return null;
  const after = nextStart(s, startAt + MINUTE_MS) ?? Infinity;
  return { startAt, endAt: Math.min(startAt + s.minutes * MINUTE_MS, after) };
}
