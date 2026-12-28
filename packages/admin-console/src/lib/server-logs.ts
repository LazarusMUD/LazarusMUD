// Server > Activity & logs: log line classes, and the "Check Logs." links (ported from the old console.js loadLogs and
// linkCheckLogs). Every "Check Logs." the console shows (a toast, a result line, a card's state) opens the Logs card.
// The old page rewrote those words into buttons; React owns this page's text, so they are marked with the CSS custom
// highlight (underline, link colour) and a click on them is caught here, without touching the DOM.
import { fmtClock, plural } from "./format";
import { isNum, isStr, shape, type Guard } from "./reply";
import { dayKeyIn, fmtIn, wallOf, zoneNow } from "./zone";
import { eventWords } from "./log-events";

export type LogLevel = "all" | "warn" | "error";
export interface LogRow { cls: "" | "error" | "warn"; at?: number; time?: string; event?: string; words?: string; rest?: string; raw?: string; line?: string }

/**
 * The lines to show, newest first: filtered by text and level; JSON lines as time / event / the rest, others as they are.
 * The filter matches the line as written or the event's plain words (lib/log-events.ts).
 * A plain line takes the time of the JSON line above it, so it lands in that line's day.
 */
export function parseLogLines(text: string, filter: string, level: LogLevel): LogRow[] {
  const f = filter.trim().toLowerCase();
  const out: LogRow[] = [];
  let at: number | undefined;
  for (const line of text.split("\n").filter(Boolean)) {
    let rec: Record<string, unknown> | null = null;
    try { rec = JSON.parse(line) as Record<string, unknown> | null; } catch { /* a console line */ }
    const isRec = !!rec && typeof rec === "object";
    if (isRec && typeof rec!.time === "string" && !Number.isNaN(Date.parse(rec!.time))) at = Date.parse(rec!.time);
    const ev = isRec && typeof rec!.event === "string" ? rec!.event : undefined;
    const words = ev ? eventWords(ev) : undefined;
    if (f && !line.toLowerCase().includes(f) && !(words && words.toLowerCase().includes(f))) continue;
    const lv = isRec ? rec!.level : undefined;
    if (level === "error" && lv !== "error") continue;
    if (level === "warn" && lv !== "error" && lv !== "warn") continue;
    if (!isRec) { out.push({ cls: "", at, raw: line }); continue; }
    const { time, level: _l, event: _e, ...rest } = rec!;
    out.push({
      cls: lv === "error" ? "error" : lv === "warn" ? "warn" : "",
      at,
      // a clock time in the console's zone; the day is the group's heading
      time: fmtClock(typeof time === "string" ? time : undefined, true),
      event: ev ?? "?",
      words: words ?? "Unnamed line",
      rest: Object.keys(rest).length ? restWords(rest) : undefined,
      line,
    });
  }
  return out.reverse();
}

/** A JSON line's other fields as words: `account kel_t · code 535`. A nested value stays JSON. */
export const restWords = (rest: Record<string, unknown>): string =>
  Object.entries(rest).map(([k, v]) => `${k.replace(/_/g, " ")} ${typeof v === "string" ? v : JSON.stringify(v)}`).join(" · ");

/** The day of a time in the console's zone, as a sortable key (YYYY-MM-DD). */
export const dayKey = (ms: number): string => dayKeyIn(ms);

/** The key of the day before a day key (calendar days, so a 23- or 25-hour day around a clock change is still one day). */
const dayBefore = (key: string): string => {
  const [y, m, d] = key.split("-").map(Number) as [number, number, number];
  return new Date(Date.UTC(y, m - 1, d - 1)).toISOString().slice(0, 10);
};

/** "Today", "Yesterday", or "Thu, Nov 12" (with the year when it is not this year), days in the console's zone. */
export function dayLabel(key: string, now: number): string {
  const today = dayKey(now);
  if (key === today) return "Today";
  if (key === dayBefore(today)) return "Yesterday";
  const [y, m, d] = key.split("-").map(Number) as [number, number, number];
  // the key is already a day in the console's zone: write that calendar day as it is
  return fmtIn(Date.UTC(y, m - 1, d, 12), { weekday: "short", month: "short", day: "numeric", ...(y === wallOf(now).y ? {} : { year: "numeric" }) }, "UTC");
}

export interface DayGroup<T> { key: string; label: string; rows: T[] }

/** Rows (newest first) split into days, newest day first; a row with no time joins the day above it. */
export function groupByDay<T>(rows: T[], timeOf: (r: T) => number | undefined, now: number): DayGroup<T>[] {
  const out: DayGroup<T>[] = [];
  for (const r of rows) {
    const t = timeOf(r);
    const key = t === undefined ? out.at(-1)?.key ?? "unknown" : dayKey(t);
    const last = out.at(-1);
    if (last && last.key === key) last.rows.push(r);
    else out.push({ key, label: key === "unknown" ? "No time" : dayLabel(key, now), rows: [r] });
  }
  return out;
}

export interface Folded<T> { row: T; count: number; oldest: T; all: T[] }

/** Back-to-back rows that `same` calls equal fold into one, with a count; `row` is the newest, `oldest` the first. */
export function foldRepeats<T>(rows: T[], same: (a: T, b: T) => boolean): Folded<T>[] {
  const out: Folded<T>[] = [];
  for (const r of rows) {
    const last = out.at(-1);
    if (last && same(last.row, r)) { last.count++; last.oldest = r; last.all.push(r); } else out.push({ row: r, count: 1, oldest: r, all: [r] });
  }
  return out;
}

/** Two log lines are repeats when everything but the time matches. */
export const sameLogLine = (a: LogRow, b: LogRow) => a.raw === b.raw && a.cls === b.cls && a.event === b.event && a.rest === b.rest;

/** One day's true counts from the server (/api/logs/days): every line, warning and error the log holds for the day. */
export interface DayCounts { day: string; lines: number; warnings: number; errors: number }
export const isDayCounts: Guard<DayCounts> = shape({ day: isStr, lines: isNum, warnings: isNum, errors: isNum });

/** A day's counts at a level: Warnings counts the day's warnings and errors, Errors its errors, All every line. */
export const countsAt = (c: DayCounts, level: LogLevel): { lines: number; errors: number; warnings: number } =>
  level === "error" ? { lines: c.errors, errors: c.errors, warnings: 0 }
    : level === "warn" ? { lines: c.warnings + c.errors, errors: c.errors, warnings: c.warnings }
      : { lines: c.lines, errors: c.errors, warnings: c.warnings };

/**
 * "42 lines · 3 errors · 1 warning" for a day's heading. With the server's `counts` it is the day's true count. Without
 * them (Find is on, or the server could not count) it is of the lines loaded, and `atLeast` marks a day that may have more.
 */
export function daySummary(rows: LogRow[], atLeast = false, counts?: { lines: number; errors: number; warnings: number }): string {
  const e = counts ? counts.errors : rows.filter((r) => r.cls === "error").length;
  const w = counts ? counts.warnings : rows.filter((r) => r.cls === "warn").length;
  const n = plural(counts ? counts.lines : rows.length, "line");
  // "loaded so far", not "N+": a count that grows as older lines load read as wrong (s427 cold read).
  return [atLeast && !counts ? `${n} loaded so far` : n, ...(e ? [plural(e, "error")] : []), ...(w ? [plural(w, "warning")] : [])].join(" · ");
}

/** The query for the range, level and time zone the server applies (/api/logs, /api/logs/days, /api/logs/download). */
export function rangeQuery(source: string, from: number | undefined, level: LogLevel): string {
  const zone = zoneNow();
  return [`source=${encodeURIComponent(source)}`, ...(from === undefined ? [] : [`from=${encodeURIComponent(new Date(from).toISOString())}`]),
    ...(level === "all" ? [] : [`level=${level}`]), ...(zone ? [`tz=${encodeURIComponent(zone)}`] : [])].join("&");
}

/** Keep the rows that hold the text (as written or as its plain words), at the level, and no older than `cutoff`. */
export function filterRows(rows: LogRow[], filter: string, level: LogLevel, cutoff?: number): LogRow[] {
  const f = filter.trim().toLowerCase();
  return rows.filter((r) => {
    if (cutoff !== undefined && r.at !== undefined && r.at < cutoff) return false;
    if (level === "error" && r.cls !== "error") return false;
    if (level === "warn" && r.cls === "") return false;
    if (!f) return true;
    return (r.line ?? r.raw ?? "").toLowerCase().includes(f) || !!r.words?.toLowerCase().includes(f);
  });
}

/** The level word a badge shows. */
export const levelOf = (r: LogRow): "info" | "warn" | "error" => (r.cls === "" ? "info" : r.cls);

/** The lines as written, oldest first, for a downloaded file. */
export const logFileText = (rows: LogRow[]): string => `${rows.slice().reverse().map((r) => r.line ?? r.raw ?? "").join("\n")}\n`;

export function pinLogsCard(): void {
  const pin = () => document.getElementById("logs-card")?.scrollIntoView({ block: "start" });
  pin();
  const t = setInterval(pin, 100);
  const events = ["wheel", "touchmove", "keydown"] as const;
  const stop = () => { clearInterval(t); for (const ev of events) removeEventListener(ev, stop); };
  for (const ev of events) addEventListener(ev, stop, { passive: true });
  setTimeout(stop, 2000);
}
