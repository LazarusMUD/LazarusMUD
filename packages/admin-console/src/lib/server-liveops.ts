// Pure helpers behind Game > Live ops (ported from the old console.js events / rates / maintenance code).
import { BOOSTS, evLen, evWhat, fmtMult, type EventEffects } from "./words";
import { fmtClock, fmtTime } from "./format";
import { arrOf, isBool, isNum, isStr, lit, nul, opt, optNul, shape, type Guard } from "./reply";
import { dayKeyIn, isoInZone, wallOf, wallToMs, type Wall } from "./zone";

/**
 * SYS-platform-beta/console-events-recurring (owner s735): how long an event lasts is a number and a unit, so 3 hours and
 * 3 days are both one entry (it was a fixed list, 30 minutes to 1 week). The console turns it into whole minutes.
 */
export type LengthUnit = "minutes" | "hours" | "days";
export const LENGTH_UNITS: { unit: LengthUnit; label: string; minutes: number }[] = [
  { unit: "minutes", label: "minutes", minutes: 1 }, { unit: "hours", label: "hours", minutes: 60 }, { unit: "days", label: "days", minutes: 1440 },
];
const MAX_MINUTES = 43200; // cap: input live-event length, 30 days
const YEAR_MS = 365 * 86400000;

/** What the event form holds. `startAt` and `endAt` are datetime-local values, read as times in the console's zone. */
export interface EventForm {
  /** Does not repeat, or every week on `days` (0 = Sunday) at `time` (HH:MM). */
  repeat: "none" | "weekly";
  days: number[];
  time: string;
  start: "now" | "at"; startAt: string;
  end: "after" | "at"; endAt: string;
  /** "After" / "Lasts": a number as typed, and its unit. */
  lasts: string; unit: LengthUnit;
}
export const defaultEventForm = (): EventForm => ({ repeat: "none", days: [], time: "", start: "now", startAt: "", end: "after", endAt: "", lasts: "1", unit: "hours" });

/** The typed length in whole minutes; NaN when it is not a positive whole number of minutes. */
export function lastsMinutes(f: Pick<EventForm, "lasts" | "unit">): number {
  const t = f.lasts.trim();
  if (!/^\d+(\.\d+)?$/.test(t)) return NaN;
  const m = Number(t) * (LENGTH_UNITS.find((u) => u.unit === f.unit)?.minutes ?? NaN);
  return Number.isInteger(m) && m >= 1 ? m : NaN;
}

/** Minutes as the number and unit the form shows: whole days, else whole hours, else minutes. */
export function lastsOf(minutes: number): Pick<EventForm, "lasts" | "unit"> {
  if (minutes % 1440 === 0) return { lasts: String(minutes / 1440), unit: "days" };
  if (minutes % 60 === 0) return { lasts: String(minutes / 60), unit: "hours" };
  return { lasts: String(minutes), unit: "minutes" };
}

export type EventWindow =
  | { ok: true; startMs: number; endMs: number; minutes: number; startIso: string | null }
  | { ok: false; refusal: string };

/**
 * A datetime-local value as an ISO time with the console zone's offset then, like 2026-11-14T18:00-05:00 (SYS-platform-beta/
 * console-time-zone). A time the clocks skip moves on by the jump; one that happens twice means the first (lib/zone.ts).
 */
export function localIso(v: string): string | null {
  const ms = wallToMs(v);
  return Number.isNaN(ms) ? null : isoInZone(ms);
}

/** The window the form describes: when it starts, when it ends, and the whole minutes the game server is told; or why not. */
export function planEvent(f: EventForm, now: number): EventWindow {
  let startMs = now;
  let startIso: string | null = null;
  if (f.start === "at") {
    startMs = f.startAt ? wallToMs(f.startAt) : NaN;
    startIso = localIso(f.startAt);
    if (Number.isNaN(startMs) || !startIso) return { ok: false, refusal: "Pick the start date and time." };
    if (startMs < now - 60000) return { ok: false, refusal: "That start time has already passed. Pick a time from now on." };
    if (startMs > now + YEAR_MS) return { ok: false, refusal: "That start is more than a year away. Pick an earlier date." };
  }
  let minutes: number;
  if (f.end === "after") {
    minutes = lastsMinutes(f);
    if (Number.isNaN(minutes)) return { ok: false, refusal: "Enter how long it lasts as a number of minutes, hours or days. It must come to a whole number of minutes." };
  }
  else {
    const endMs = f.endAt ? wallToMs(f.endAt) : NaN;
    if (Number.isNaN(endMs)) return { ok: false, refusal: "Pick the end date and time." };
    if (endMs <= startMs) return { ok: false, refusal: "The end must be after the start." };
    // a Now start carries seconds: round up, so End At 18:00 never reads as "2 hours 59 minutes" (ends under a minute late)
    minutes = Math.max(1, (f.start === "now" ? Math.ceil : Math.round)((endMs - startMs) / 60000));
  }
  if (!(minutes >= 1)) return { ok: false, refusal: "Choose how long it runs." };
  if (minutes > MAX_MINUTES) return { ok: false, refusal: "An event can run for 30 days at most. Pick an earlier end." };
  return { ok: true, startMs, endMs: startMs + minutes * 60000, minutes, startIso };
}

const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const two = (n: number) => String(n).padStart(2, "0");
const clock = (w: Wall) => `${two(w.h)}:${two(w.mi)}`;
const dayStamp = (w: Wall) => `${DAYS[w.wd]} ${w.d} ${MONTHS[w.mo - 1]}, ${clock(w)}`;

/**
 * "Runs Sat 14 Nov, 18:00 to 20:00, 2 hours in all." in the console's zone (the form names the zone beside it); the end
 * repeats the day only when it is another day.
 */
export function eventSummary(w: Extract<EventWindow, { ok: true }>, startsNow: boolean): string {
  const s = wallOf(w.startMs), e = wallOf(w.endMs);
  const sameDay = dayKeyIn(w.startMs) === dayKeyIn(w.endMs);
  return `Runs ${startsNow ? "from now, " : ""}${dayStamp(s)} to ${sameDay ? clock(e) : dayStamp(e)}, ${evLen(w.minutes * 60000)} in all.`;
}

/** Events not yet over whose time overlaps the new window. */
export function overlapping(events: GameEvent[], w: { startMs: number; endMs: number }): GameEvent[] {
  return events.filter((e) => e.state !== "ended" && e.startAt < w.endMs && e.endAt > w.startMs);
}

/** The boosts the form holds, as typed (a blank counts as 1). */
export interface BoostForm { dropMultiplier: string; spawnMultiplier: string; regenMultiplier: string }
export const noBoosts = (): BoostForm => ({ dropMultiplier: "1", spawnMultiplier: "1", regenMultiplier: "1" });
export const BOOST_CAP = 10; // cap: input highest boost multiplier

/** A note for each overlapped event: it is allowed, and the rates and boosts multiply. */
export function overlapNotes(hits: GameEvent[], exp: number, cash: number, boosts: EventEffects = {}): string[] {
  return hits.map((e) => {
    const pairs: string[] = [];
    const add = (what: string, a: number, b: number | undefined, cap: number) => {
      if (a !== 1 && b !== undefined && b !== 1 && Number.isFinite(a)) pairs.push(`${what} ${fmtMult(a)} and ${fmtMult(b)} pay ${fmtMult(Math.min(cap, a * b))}`);
    };
    add("experience", exp, e.expMultiplier, 1000);
    add("coins", cash, e.cashMultiplier, 1000);
    for (const b of BOOSTS) add(b.words, boosts[b.key] ?? 1, e[b.key], BOOST_CAP);
    return `Overlaps ${e.name}.${pairs.length ? ` Rates multiply while both run: ${pairs.join("; ")}.` : ""}`;
  });
}

/** A rate the sysop typed: a plain number above 0, at most 1000. */
export const validRate = (v: string): boolean => /^\d+(\.\d+)?$/.test(v) && Number(v) > 0 && Number(v) <= 1000;
/** A boost the sysop typed: a plain number from 1 to 10. */
/** SYS-platform-beta/everyday-rates (ADR-0014 §7): an everyday drop, spawn or regen rate is above 0 and at most 10. */
export const validEverydayRate = (v: string): boolean => /^\d+(\.\d+)?$/.test(v) && Number(v) > 0 && Number(v) <= 10;
export const validBoost = (v: string): boolean => /^\d+(\.\d+)?$/.test(v) && Number(v) >= 1 && Number(v) <= BOOST_CAP;

export interface GameEvent extends EventEffects { id: number; name: string; state: string; startAt: number; endAt: number; seriesId?: number | null }
export interface EventPreset extends EventEffects { id: number; name: string; minutes: number; repeatDays?: number; startMinute?: number }
export interface EventsResult {
  events: GameEvent[];
  presets?: EventPreset[];
  series?: EventSeries[];
  now?: number;
  rates?: EventEffects;
  capped?: { [K in keyof EventEffects]?: boolean };
  cap?: number;
  boostCap?: number;
}
const effectFields = { expMultiplier: opt(isNum), cashMultiplier: opt(isNum), dropMultiplier: opt(isNum), spawnMultiplier: opt(isNum), regenMultiplier: opt(isNum) };
const isGameEvent: Guard<GameEvent> = shape({ ...effectFields, id: isNum, name: isStr, state: isStr, startAt: isNum, endAt: isNum, seriesId: optNul(isNum) });
const isEventPreset: Guard<EventPreset> = shape({ ...effectFields, id: isNum, name: isStr, minutes: isNum, repeatDays: opt(isNum), startMinute: opt(isNum) });
const isEventSeries: Guard<EventSeries> = shape({
  ...effectFields, id: isNum, name: isStr, days: arrOf(isNum), startMinute: isNum, minutes: isNum,
  run: nul(shape({ id: isNum, startAt: isNum, endAt: isNum, state: lit("running", "upcoming") })),
});
export const isEventsResult: Guard<EventsResult> = shape({
  events: arrOf(isGameEvent), presets: opt(arrOf(isEventPreset)), series: opt(arrOf(isEventSeries)), now: opt(isNum), rates: opt(shape(effectFields)),
  capped: opt(shape({ expMultiplier: opt(isBool), cashMultiplier: opt(isBool), dropMultiplier: opt(isBool), spawnMultiplier: opt(isBool), regenMultiplier: opt(isBool) })),
  cap: opt(isNum), boostCap: opt(isNum),
});

/** The words and numbers after the name and length in `events start` / `events preset-save`: rates, then boosts that are not 1. */
export function rateArgs(exp: string, cash: string, boosts: BoostForm): string[] {
  const out = ["exp", exp, "coins", cash];
  if (Number(boosts.dropMultiplier) !== 1) out.push("drops", boosts.dropMultiplier);
  if (Number(boosts.spawnMultiplier) !== 1) out.push("spawns", boosts.spawnMultiplier);
  if (Number(boosts.regenMultiplier) !== 1) out.push("regen", boosts.regenMultiplier);
  return out;
}

/** A preset's length as the nearest way to say it: whole minutes, 1 minute to 30 days. */
export const presetLength = (minutes: number): string => evLen(minutes * 60000);

/** "Rates in effect now: ..." under a running event (what players get now, and the caps when they cut it). */
export function payingLine(r: EventsResult): string | null {
  if (!r.rates || !r.events.some((e) => e.state === "running")) return null;
  const cut: string[] = [];
  if (r.capped?.expMultiplier) cut.push("experience");
  if (r.capped?.cashMultiplier) cut.push("coin");
  const boosts = BOOSTS.filter((b) => (r.rates?.[b.key] ?? 1) !== 1);
  const cutBoosts = BOOSTS.filter((b) => r.capped?.[b.key]);
  const paying = [`experience ${fmtMult(r.rates.expMultiplier ?? 1)}`, `coins ${fmtMult(r.rates.cashMultiplier ?? 1)}`, ...boosts.map((b) => `${b.words} ${fmtMult(r.rates?.[b.key] ?? 1)}`)];
  let line = `Rates in effect now: ${paying.join(", ")}.`;
  if (cut.length) line += ` The ${cut.join(" and ")} ${cut.length > 1 ? "rates are" : "rate is"} capped at ${fmtMult(r.cap ?? 1000)}.`;
  if (cutBoosts.length) line += ` ${cutBoosts.map((b) => b.words).join(" and ").replace(/^./, (c) => c.toUpperCase())} ${cutBoosts.length > 1 ? "are" : "is"} capped at ${fmtMult(r.boostCap ?? BOOST_CAP)}.`;
  return line;
}

/* ---- SYS-platform-beta/console-events-recurring: weekly series (owner picks s735: 1A, 2A, 3A, 4A) ---- */

export const DAY_NAMES = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
/** The day boxes, Monday first. */
export const WEEK_ORDER = [1, 2, 3, 4, 5, 6, 0];

export interface EventSeries extends EventEffects {
  id: number; name: string; days: number[]; startMinute: number; minutes: number;
  /** The run that is on now or comes next. */
  run: { id: number; startAt: number; endAt: number; state: "running" | "upcoming" } | null;
}

/** "Sunday", "Sat and Sun", "Mon, Wed and Fri", "day" (every day), Monday first. */
export function seriesDays(days: number[]): string {
  if (new Set(days).size === 7) return "day";
  const list = WEEK_ORDER.filter((d) => days.includes(d));
  if (list.length === 1) return DAY_NAMES[list[0]!]!;
  const names = list.map((d) => DAY_NAMES[d]!.slice(0, 3));
  return `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
}

/** "18:00" from minutes after midnight. */
export const clockOf = (minute: number) => `${two(Math.floor(minute / 60))}:${two(minute % 60)}`;

/** The shortest gap between two runs' starts in days, and the refusal naming it when a run would last past it (the server checks it too). */
export function seriesGapRefusal(days: number[], minutes: number): string | null {
  const list = [...new Set(days)].sort((a, b) => a - b);
  if (!list.length) return null;
  let best = { gap: 8, from: list[0]!, to: list[0]! };
  list.forEach((d, i) => {
    const next = list[(i + 1) % list.length]!;
    const gap = list.length === 1 ? 7 : (next - d + 7) % 7;
    if (gap < best.gap) best = { gap, from: d, to: next };
  });
  if (minutes <= best.gap * 1440) return null;
  const span = best.from === best.to ? `${DAY_NAMES[best.from]} to the next ${DAY_NAMES[best.to]}` : `${DAY_NAMES[best.from]} to ${DAY_NAMES[best.to]}`;
  return `Each run must end before the next one starts. ${span} is ${best.gap === 1 ? "1 day" : `${best.gap} days`}, but the event lasts ${evLen(minutes * 60000)}. Make it shorter or untick a day.`;
}

export type SeriesPlan =
  | { ok: true; days: number[]; startMinute: number; minutes: number; nextMs: number }
  | { ok: false; refusal: string };

/** The repeat the form describes, with its next start in the console's zone; or why not. */
export function planSeries(f: EventForm, now: number): SeriesPlan {
  if (!f.days.length) return { ok: false, refusal: "Tick at least one day for the event to repeat on." };
  const m = /^(\d{1,2}):(\d\d)$/.exec(f.time.trim());
  if (!m || Number(m[1]) > 23 || Number(m[2]) > 59) return { ok: false, refusal: "Pick the start time." };
  const startMinute = Number(m[1]) * 60 + Number(m[2]);
  const minutes = lastsMinutes(f);
  if (Number.isNaN(minutes)) return { ok: false, refusal: "Enter how long each run lasts as a number of minutes, hours or days. It must come to a whole number of minutes." };
  if (minutes > MAX_MINUTES) return { ok: false, refusal: "An event can run for 30 days at most. Make it shorter." };
  const gap = seriesGapRefusal(f.days, minutes);
  if (gap) return { ok: false, refusal: gap };
  const nextMs = nextSeriesStart(f.days, startMinute, now);
  return { ok: true, days: [...new Set(f.days)].sort((a, b) => a - b), startMinute, minutes, nextMs };
}

/** The first start at or after `now` in the console's zone (the server plans by the same clock: its zone is the console's). */
export function nextSeriesStart(days: number[], startMinute: number, now: number): number {
  const w = wallOf(now);
  for (let i = 0; i <= 7; i++) {
    const d = new Date(Date.UTC(w.y, w.mo - 1, w.d + i));
    if (!days.includes(d.getUTCDay())) continue;
    const t = wallToMs(`${d.getUTCFullYear()}-${two(d.getUTCMonth() + 1)}-${two(d.getUTCDate())}T${clockOf(startMinute)}`);
    if (t >= now) return t;
  }
  return NaN;
}

/** "Every Sunday, 00:00 for 1 day." */
export const seriesRule = (s: { days: number[]; startMinute: number; minutes: number }) => `Every ${seriesDays(s.days)}, ${clockOf(s.startMinute)} for ${evLen(s.minutes * 60000)}.`;

/** The form's line for a series: "Runs every Sunday, 00:00 for 1 day. Next: Sun 15 Nov, 00:00." */
export function seriesSummary(p: Extract<SeriesPlan, { ok: true }>): string {
  return `Runs every ${seriesDays(p.days)}, ${clockOf(p.startMinute)} for ${evLen(p.minutes * 60000)}. Next: ${dayStamp(wallOf(p.nextMs))}.`;
}

/** A series row's second line (pick 3A): "Every Sunday, 00:00 for 1 day. Next: Sun 14 Dec. Starts in 3 days." */
export function seriesLine(s: EventSeries, now: number): string {
  const rule = seriesRule(s);
  if (!s.run) return rule;
  if (s.run.state === "running") return `${rule} Ends in ${evLen(s.run.endAt - now)}.`;
  const w = wallOf(s.run.startAt);
  return `${rule} Next: ${DAYS[w.wd]} ${w.d} ${MONTHS[w.mo - 1]}. Starts in ${evLen(s.run.startAt - now)}.`;
}

/** The words after `events series-start` / `series-edit <id>`: name, minutes, days, time, then the rates. */
export function seriesArgs(name: string, p: Extract<SeriesPlan, { ok: true }>, rates: string[]): string[] {
  return [name, String(p.minutes), "days", p.days.map((d) => DAY_NAMES[d]!.slice(0, 3).toLowerCase()).join(","), "time", clockOf(p.startMinute), ...rates];
}

export const eventWhen = (e: GameEvent, now: number): string =>
  e.state === "running" ? `Ends in ${evLen(e.endAt - now)}` : `Starts in ${evLen(e.startAt - now)}`;
export { evWhat };

/** engine platform/maintenance.ts MaintenanceState (`maintenance`; since and closeAt are null when not set). */
export interface Maintenance { on: boolean; since?: string | null; closeAt?: string | null; text?: string; allow?: string[] }
export const isMaintenance: Guard<Maintenance> = shape({ on: isBool, since: optNul(isStr), closeAt: optNul(isStr), text: opt(isStr), allow: opt(arrOf(isStr)) });

/** The maintenance card's state line. */
export function maintenanceState(st: Maintenance): { text: string; quiet: boolean } {
  const who = st.allow?.length ? ` Accounts that may enter while it is closed: ${st.allow.join(", ")}.` : "";
  const closing = !st.on && !!st.closeAt;
  const text = st.on
    ? `The game is closed${st.since ? ` since ${fmtTime(st.since)}` : ""}. Players see: The game is down for maintenance.${st.text ? ` ${st.text}` : ""}${who}`
    : closing ? `The game closes at ${fmtClock(st.closeAt)}.${who}` : `The game is open.${who}`;
  return { text, quiet: !st.on && !closing };
}
