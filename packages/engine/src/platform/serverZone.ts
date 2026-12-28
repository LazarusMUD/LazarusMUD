/**
 * SYS-platform-beta/server-zone-wall-clock (owner s470): the server's ONE time zone. The DLL read the BBS machine's local
 * clock for every wall-clock rule (the nightly cleanup time, a monster's time-of-day window, the restock and gang dates);
 * here that machine is the console's Time zone (Server › Settings › General, `console.timeZone`), so the game runs on the
 * same clock the sysop reads times in. Not set: this process's own zone (a container is often UTC).
 *
 * Module state like `sysopOptions`: set at boot from the saved setting and again when the console changes it.
 */
import { hostZone } from "./consoleZone.js";

let zone = "";
let fmt: Intl.DateTimeFormat | null = null;

/** Use `name` (an IANA zone) for the wall clock; "" = this process's own zone. A name the host does not know is ignored. */
export function setServerZone(name: string): void {
  if (name === zone) return;
  if (name) {
    try {
      fmt = new Intl.DateTimeFormat("en-US", {
        timeZone: name, hourCycle: "h23", year: "numeric", month: "numeric", day: "numeric", hour: "numeric", minute: "numeric", second: "numeric",
      });
    } catch {
      return;
    }
  } else fmt = null;
  zone = name;
}

/** The zone the wall clock reads in now. */
export function serverZone(): string {
  return zone || hostZone();
}

export interface WallClock {
  year: number;
  /** 1-12. */
  month: number;
  day: number;
  hour: number;
  minute: number;
  second: number;
}

/** The server's local wall clock at `ms`. */
export function wallClock(ms: number): WallClock {
  if (!fmt) {
    const d = new Date(ms);
    return { year: d.getFullYear(), month: d.getMonth() + 1, day: d.getDate(), hour: d.getHours(), minute: d.getMinutes(), second: d.getSeconds() };
  }
  const p: Record<string, number> = {};
  for (const part of fmt.formatToParts(new Date(ms))) if (part.type !== "literal") p[part.type] = Number(part.value);
  return { year: p.year, month: p.month, day: p.day, hour: p.hour, minute: p.minute, second: p.second };
}

/** Minute of the server's local day (hour*60 + minute). */
export function wallMinuteOfDay(ms: number): number {
  const w = wallClock(ms);
  return w.hour * 60 + w.minute;
}

/** The server zone's offset at `ms`: its wall clock minus UTC, in ms. */
function offsetAt(ms: number): number {
  const w = wallClock(ms);
  return Date.UTC(w.year, w.month - 1, w.day, w.hour, w.minute, w.second) - Math.floor(ms / 1000) * 1000;
}

/**
 * SYS-platform-beta/console-events-recurring: the instant the server's wall clock reads `year-month-day hour:minute`. A time
 * the clocks skip moves on by the jump (02:30 on a spring-forward night is 03:30); one that happens twice is the first.
 */
export function wallToMs(year: number, month: number, day: number, hour: number, minute: number): number {
  const want = Date.UTC(year, month - 1, day, hour, minute);
  const near = want - offsetAt(want);
  const sixHours = 6 * 3600_000;
  const before = want - offsetAt(near - sixHours);
  const after = want - offsetAt(near + sixHours);
  const hits = [before, after].filter((t) => offsetAt(t) + t === want);
  return hits.length ? Math.min(...hits) : before;
}
