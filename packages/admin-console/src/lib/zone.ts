// SYS-platform-beta/console-time-zone (owner s433): every console time shows in ONE zone, the one set on Server › Settings
// › General for the whole server (every sysop sees the same), or the server's own zone until one is set. This is the one
// place a time becomes words or a typed time becomes a moment: format.ts and the pages go through it, never through
// toLocale*String or a Date's local getters (those follow the browser). Relative times ("4 min ago") need no zone.

/** The browser's own zone: only the last fallback, before the console has heard from the server. */
export const browserZone = (): string => {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
  } catch {
    return "UTC";
  }
};

/** True when this browser can show times in `zone`. */
export function isZone(zone: string | null | undefined): zone is string {
  if (!zone) return false;
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: zone });
    return true;
  } catch {
    return false;
  }
}

let current = "";
const fmts = new Map<string, Intl.DateTimeFormat>();

/** Use the first zone in the list this browser knows (the saved one, then the server's own); the browser's when none. */
export function setZone(...choices: (string | null | undefined)[]): string {
  const next = choices.find(isZone) ?? browserZone();
  if (next !== current) {
    current = next;
    fmts.clear();
  }
  return current;
}

/** The zone console times show in now. */
export const zoneNow = (): string => current || browserZone();

/** The zone names this browser knows, for the pick list (UTC first). */
export function zoneNames(): string[] {
  let list: string[] = [];
  try {
    list = (Intl as unknown as { supportedValuesOf?: (k: string) => string[] }).supportedValuesOf?.("timeZone") ?? [];
  } catch { /* an old browser: the box still takes a typed name */ }
  return ["UTC", ...list.filter((z) => z !== "UTC")];
}

const fmt = (opts: Intl.DateTimeFormatOptions, zone: string, locale?: string): Intl.DateTimeFormat => {
  const key = `${locale ?? ""}|${zone}|${JSON.stringify(opts)}`;
  let f = fmts.get(key);
  if (!f) {
    f = new Intl.DateTimeFormat(locale, { ...opts, timeZone: zone });
    fmts.set(key, f);
  }
  return f;
};

/** A moment (epoch ms) in words, in the console's zone (or `zone`), with the browser's own way of writing dates. */
export function fmtIn(ms: number, opts: Intl.DateTimeFormatOptions, zone = zoneNow()): string {
  return Number.isFinite(ms) ? fmt(opts, zone).format(ms) : "";
}

/** A moment's wall clock in a zone: year, month 1-12, day, hour 0-23, minute, second, weekday 0 (Sunday) to 6. */
export interface Wall { y: number; mo: number; d: number; h: number; mi: number; s: number; wd: number }
const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
export function wallOf(ms: number, zone = zoneNow()): Wall {
  const parts = fmt({ year: "numeric", month: "numeric", day: "numeric", hour: "numeric", minute: "numeric", second: "numeric", weekday: "short", hourCycle: "h23" }, zone, "en-US").formatToParts(ms);
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? "";
  return { y: Number(get("year")), mo: Number(get("month")), d: Number(get("day")), h: Number(get("hour")) % 24, mi: Number(get("minute")), s: Number(get("second")), wd: WEEKDAYS.indexOf(get("weekday")) };
}

/** How far the zone's clock is ahead of UTC at a moment, in ms (-8 h in Los Angeles in winter). */
export function offsetMs(ms: number, zone = zoneNow()): number {
  const whole = Math.floor(ms / 1000) * 1000;
  const w = wallOf(whole, zone);
  return Date.UTC(w.y, w.mo - 1, w.d, w.h, w.mi, w.s) - whole;
}

const two = (n: number) => String(n).padStart(2, "0");

/** The day a moment falls on in the zone, as a sortable key (YYYY-MM-DD). */
export function dayKeyIn(ms: number, zone = zoneNow()): string {
  const w = wallOf(ms, zone);
  return `${w.y}-${two(w.mo)}-${two(w.d)}`;
}

/** A moment as a date-time box's value in the zone ("2026-11-14T18:00"). */
export function wallValue(ms: number, zone = zoneNow()): string {
  const w = wallOf(ms, zone);
  return `${w.y}-${two(w.mo)}-${two(w.d)}T${two(w.h)}:${two(w.mi)}`;
}

/**
 * A typed date and time ("2026-11-14T18:00", a date-time box's value) read as that clock time in the zone, as epoch ms;
 * NaN when it is not a date and time. Where the clocks go back, a time that happens twice means the first. Where they
 * jump forward, a time that never happens moves on by the jump (02:30 on the spring change reads as 03:30), the way a
 * calendar does.
 */
export function wallToMs(value: string, zone = zoneNow()): number {
  const m = /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})(?::(\d{2}))?$/.exec(value.trim());
  if (!m) return NaN;
  const [y, mo, d, h, mi, s] = m.slice(1).map((x) => Number(x ?? 0)) as [number, number, number, number, number, number];
  const guess = Date.UTC(y, mo - 1, d, h, mi, s);
  const back = new Date(guess);
  if (back.getUTCFullYear() !== y || back.getUTCMonth() !== mo - 1 || back.getUTCDate() !== d || h > 23 || mi > 59 || s > 59) return NaN;
  const before = offsetMs(guess - 86_400_000, zone), after = offsetMs(guess + 86_400_000, zone);
  const fits = [guess - before, guess - after].filter((t) => offsetMs(t, zone) === guess - t);
  return fits.length ? Math.min(...fits) : guess - before;
}

/** A moment as an ISO time with the zone's offset then ("2026-11-14T18:00-08:00"), to the minute. */
export function isoInZone(ms: number, zone = zoneNow()): string {
  const off = Math.round(offsetMs(ms, zone) / 60_000);
  const a = Math.abs(off);
  return `${wallValue(ms, zone)}${off < 0 ? "-" : "+"}${two(Math.floor(a / 60))}:${two(a % 60)}`;
}
