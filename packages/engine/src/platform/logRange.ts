/**
 * The Logs card's server side for a whole log (SYS-platform-beta/console-logs-server-range): a time range, a count per day,
 * and a file download. Each reads a log as a stream of lines, one at a time, so a big log never sits in memory.
 * A JSON line carries its own `time` and `level`; a plain line takes the time of the line above it (as the card shows it).
 */
import { createReadStream, existsSync } from "node:fs";
import { createInterface } from "node:readline";
import type { Readable } from "node:stream";

export type LogLevelName = "info" | "warn" | "error";
export interface LogLine { line: string; /** ms since the epoch; undefined before the first timed line */ time?: number; level: LogLevelName }

/** The level filter's choices: every line, warnings and errors, or errors only. */
export const LEVEL_FILTERS = ["all", "warn", "error"] as const;
export type LevelFilter = (typeof LEVEL_FILTERS)[number];

export interface LogWindow { from?: Date; to?: Date; level?: LevelFilter }

const ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d{1,3})?)?(Z|[+-]\d{2}:\d{2})$/;

/** A time param: an ISO time with its zone ("2026-11-14T10:00:00Z"), or an error in plain words. */
export function parseTime(name: string, raw: string | null): Date | undefined | { error: string } {
  if (raw === null || raw === "") return undefined;
  const d = new Date(raw);
  if (!ISO.test(raw) || Number.isNaN(d.getTime())) return { error: `bad ${name}: use a time like 2026-11-14T10:00:00Z` };
  return d;
}

/** The `from`, `to` and `level` params as a window, or an error in plain words. */
export function parseWindow(q: URLSearchParams): LogWindow | { error: string } {
  const from = parseTime("from", q.get("from"));
  if (from && "error" in from) return from;
  const to = parseTime("to", q.get("to"));
  if (to && "error" in to) return to;
  if (from && to && from.getTime() >= to.getTime()) return { error: "bad range: from must be before to" };
  const level = q.get("level") ?? "all";
  if (!(LEVEL_FILTERS as readonly string[]).includes(level)) return { error: "bad level: use all, warn or error" };
  return { from: from as Date | undefined, to: to as Date | undefined, level: level as LevelFilter };
}

/** A time zone name the host knows ("Europe/Berlin"), or UTC when absent; an error in plain words otherwise. */
export function parseZone(raw: string | null): string | { error: string } {
  if (!raw) return "UTC";
  try { new Intl.DateTimeFormat("en-CA", { timeZone: raw }); return raw; } catch { return { error: "bad tz: use a time zone name like Europe/Berlin" }; }
}

/** The day (YYYY-MM-DD) a time falls on in a zone. Cached by quarter hour (zone offsets are whole quarter hours). */
export function dayFormatter(zone: string): (ms: number) => string {
  const fmt = new Intl.DateTimeFormat("en-CA", { timeZone: zone, year: "numeric", month: "2-digit", day: "2-digit" });
  const cache = new Map<number, string>();
  return (ms) => {
    const bucket = Math.floor(ms / 900_000);
    let day = cache.get(bucket);
    if (day === undefined) {
      day = fmt.format(new Date(bucket * 900_000));
      if (cache.size > 5000) cache.clear();
      cache.set(bucket, day);
    }
    return day;
  };
}

/** Parse one line: JSON lines give time and level; `carry` is the time of the line above for a plain one. */
export function readLine(line: string, carry: number | undefined): LogLine {
  if (line.startsWith("{")) {
    try {
      const rec = JSON.parse(line) as { time?: unknown; level?: unknown } | null;
      if (rec && typeof rec === "object") {
        const ms = typeof rec.time === "string" ? Date.parse(rec.time) : NaN;
        return { line, time: Number.isNaN(ms) ? carry : ms, level: rec.level === "error" ? "error" : rec.level === "warn" ? "warn" : "info" };
      }
    } catch { /* a console line */ }
  }
  return { line, time: carry, level: "info" };
}

/** Whether a line is in the window. With a time bound, a line with no time yet is out. */
export function inWindow(l: LogLine, w: LogWindow): boolean {
  if (w.level === "error" && l.level !== "error") return false;
  if (w.level === "warn" && l.level === "info") return false;
  if (w.from || w.to) {
    if (l.time === undefined) return false;
    if (w.from && l.time < w.from.getTime()) return false;
    if (w.to && l.time >= w.to.getTime()) return false;
  }
  return true;
}

/** The lines of a stream that are in the window, oldest first. Closes the stream when the caller stops early. */
export async function* windowLines(lines: AsyncIterable<string>, w: LogWindow): AsyncGenerator<LogLine> {
  let carry: number | undefined;
  for await (const raw of lines) {
    if (!raw) continue;
    const l = readLine(raw, carry);
    carry = l.time;
    if (inWindow(l, w)) yield l;
  }
}

/** The lines of a readable (a file or `docker logs`), one at a time. */
export function linesOf(stream: Readable): AsyncIterable<string> {
  return createInterface({ input: stream, crlfDelay: Infinity });
}

/** A log file as a stream of lines; undefined when the file is not there yet. */
export function fileLines(path: string): { lines: AsyncIterable<string>; close: () => void } | undefined {
  if (!existsSync(path)) return undefined;
  const s = createReadStream(path, { encoding: "utf8" });
  return { lines: linesOf(s), close: () => s.destroy() };
}

export interface DayCount { day: string; lines: number; warnings: number; errors: number }

/** Lines, warnings and errors per day (in `zone`) over a stream, newest day first. Lines with no time yet are not counted. */
export async function countDays(lines: AsyncIterable<string>, w: LogWindow, zone: string): Promise<DayCount[]> {
  const dayOf = dayFormatter(zone);
  const days = new Map<string, DayCount>();
  for await (const l of windowLines(lines, { from: w.from, to: w.to })) {
    if (l.time === undefined) continue;
    const day = dayOf(l.time);
    let d = days.get(day);
    if (!d) days.set(day, (d = { day, lines: 0, warnings: 0, errors: 0 }));
    d.lines++;
    if (l.level === "warn") d.warnings++;
    else if (l.level === "error") d.errors++;
  }
  return [...days.values()].sort((a, b) => (a.day < b.day ? 1 : -1));
}
