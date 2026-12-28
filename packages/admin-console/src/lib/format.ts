// Times, sizes and counts as the console shows them (ported from the old console.js).
import { fmtIn } from "./zone";

export const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
export const cap1 = (t: string) => (t ? t[0]!.toUpperCase() + t.slice(1) : t);

/** An ISO time or a SQLite "YYYY-MM-DD HH:MM:SS" (UTC) as epoch ms; NaN when it is neither. */
export const timeMs = (iso: string): number => Date.parse(iso.includes("T") || iso.endsWith("Z") ? iso : `${iso.replace(" ", "T")}Z`);

/** A time the server sent (ISO, SQLite UTC, or epoch ms) as epoch ms; NaN when it is none of them. */
const msOf = (t: string | number): number => (typeof t === "number" ? t : timeMs(t));
/** Words for a time in the console's zone (lib/zone.ts); the text as it came when it is not a time. */
const words = (t: string | number | null | undefined, opts: Intl.DateTimeFormatOptions): string => {
  if (t === null || t === undefined || t === "") return "";
  const ms = msOf(t);
  return Number.isNaN(ms) ? String(t) : fmtIn(ms, opts);
};

// SYS-platform-beta/console-time-zone: every console time is written by one of these, in the console's zone.
/** "Nov 14, 06:30 PM". */
export const fmtTime = (t: string | number | null | undefined): string => words(t, { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" });
/** "Sat, Nov 14, 06:30 PM": a time someone plans by (events, a restart). */
export const fmtWhen = (t: string | number | null | undefined): string => words(t, { weekday: "short", month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" });
/** "06:30 PM", or "06:30:15 PM" with seconds: the clock under a day's heading. */
export const fmtClock = (t: string | number | null | undefined, seconds = false): string =>
  words(t, { hour: "2-digit", minute: "2-digit", ...(seconds ? { second: "2-digit" } : {}) });
/** "Nov 14". */
export const fmtDay = (t: string | number | null | undefined): string => words(t, { month: "short", day: "numeric" });
export const fmtSecs = (s: number) => (s >= 60 ? `${Math.floor(s / 60)}m ${String(s % 60).padStart(2, "0")}s` : `${s}s`);
/** "4:59", "1:05:00": a countdown in clock form, for the phone top bar (console-topbar-360, owner s507). */
export const fmtCountdown = (s: number) => {
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), ss = String(s % 60).padStart(2, "0");
  return h ? `${h}:${String(m).padStart(2, "0")}:${ss}` : `${m}:${ss}`;
};
export const fmtSecsLater = (s: number) => (s % 60 === 0 && s >= 60 ? plural(s / 60, "minute") : fmtSecs(s));
/** "under a minute", "4 min", "3 h", "2 days": how long since an ISO time. */
export const fmtAge = (iso: string): string => {
  const m = Math.max(0, Math.round((Date.now() - Date.parse(iso)) / 60_000));
  return m < 1 ? "under a minute" : m < 90 ? `${m} min` : m < 48 * 60 ? `${Math.round(m / 60)} h` : plural(Math.round(m / 1440), "day");
};
export const fmtSize = (n: number) => (n >= 1048576 ? `${(n / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);
export const fmtUptime = (sec: number): string => {
  const m = Math.floor(sec / 60), h = Math.floor(m / 60), d = Math.floor(h / 24);
  if (d > 0) return `${plural(d, "day")}${h % 24 ? ` ${h % 24} h` : ""}`;
  if (h > 0) return `${h} h${m % 60 ? ` ${m % 60} min` : ""}`;
  return m > 0 ? `${m} min` : "under a minute";
};

/** A time the server sent as epoch ms for sorting; null when it is empty or not a time (sorts last). */
export const sortTime = (t: string | null | undefined): number | null => { if (!t) return null; const n = timeMs(t); return Number.isNaN(n) ? null : n; };
