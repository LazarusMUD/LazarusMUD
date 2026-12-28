import { MAX_BANNER_LABEL, MAX_EVERYDAY_RATE, MAX_MULTIPLIER, cleanBannerLabel, validMultiplier, type EverydayRateKey, type OperatorOptions } from "./operatorOptions.js";

/**
 * SYS-platform-beta/live-events: timed events the operator starts or schedules from the console (ADR-0025, DIVERGENCE.md
 * D-028 exp, D-029 coins). Vanilla has no events; with none scheduled every rate is the operator option's, so the harness
 * (which never schedules one) diffs a vanilla world. An event multiplies the operator's rate while it runs: a 2x event on a
 * 3x server pays 6x, and two 2x events at once pay 4x (capped at MAX_MULTIPLIER). Times are epoch ms from the injected clock.
 *
 * SYS-platform-beta/live-events-more-effects (s435, ADR-0025 amendment): an event can also boost item drops (D-031), monster
 * spawns (D-032) and health/mana regeneration (D-033): the running events' product, capped at MAX_BOOST. Each hooks a
 * comparison or an amount, never a draw, so a x1 world draws exactly as vanilla. SYS-platform-beta/everyday-rates (ADR-0014 §7,
 * D-036..D-038): the operator's everyday rate multiplies in too (`everydayRate`), the product again capped at MAX_BOOST.
 */
export interface LiveEvent {
  id: number;
  /** Shown in the notices and, when the operator set no banner label, as the client's top-bar banner. */
  name: string;
  startAt: number;
  /** Exclusive: the event is over at this instant. Ending one early sets it to "now". */
  endAt: number;
  expMultiplier: number;
  cashMultiplier: number;
  /** Item-drop chance at spawn (world/spawn.ts rollMonsterLoot; D-031). */
  dropMultiplier: number;
  /** Monster spawn speed: room regen delay and the create pass's odds (world/generate.ts, world/respawn.ts; D-032). */
  spawnMultiplier: number;
  /** Health and mana regeneration amounts (world/playerTicks.ts; D-033). */
  regenMultiplier: number;
  /** SYS-platform-beta/console-events-recurring: the series this run belongs to; none (or null) for a one-off event. */
  seriesId?: number | null;
}

/** The three event boosts (D-031..D-033); the operator's everyday rate for each multiplies in (D-036..D-038). */
export const BOOST_KEYS = ["dropMultiplier", "spawnMultiplier", "regenMultiplier"] as const satisfies readonly EverydayRateKey[];
export type BoostKey = (typeof BOOST_KEYS)[number];
/** An event's boost is from 1 to MAX_BOOST, alone or stacked; the everyday rate times the boosts caps here too. */
export const MAX_BOOST = MAX_EVERYDAY_RATE;

export function validBoost(n: unknown): n is number {
  return typeof n === "number" && Number.isFinite(n) && n >= 1 && n <= MAX_BOOST;
}

/** What the running events add on top of the operator options. Boosts here are already capped at MAX_BOOST. */
export interface EventBoost {
  expMultiplier: number;
  cashMultiplier: number;
  dropMultiplier: number;
  spawnMultiplier: number;
  regenMultiplier: number;
  /** The running events' names, oldest start first. */
  names: string[];
}

export const NO_EVENT_BOOST: Readonly<EventBoost> = Object.freeze({
  expMultiplier: 1, cashMultiplier: 1, dropMultiplier: 1, spawnMultiplier: 1, regenMultiplier: 1, names: [] as string[],
});

/** The effects an event row carries (a preset has the same ones). */
export type EventEffects = Pick<LiveEvent, "expMultiplier" | "cashMultiplier" | BoostKey>;

export function isRunning(e: LiveEvent, now: number): boolean {
  return e.startAt <= now && now < e.endAt;
}

/** The product of every running event's multipliers. */
export function eventBoost(events: readonly LiveEvent[], now: number): EventBoost {
  const running = events.filter((e) => isRunning(e, now)).sort((a, b) => a.startAt - b.startAt || a.id - b.id);
  if (running.length === 0) return NO_EVENT_BOOST;
  let exp = 1;
  let cash = 1;
  const boost = { dropMultiplier: 1, spawnMultiplier: 1, regenMultiplier: 1 };
  for (const e of running) {
    exp *= e.expMultiplier;
    cash *= e.cashMultiplier;
    for (const k of BOOST_KEYS) boost[k] *= e[k];
  }
  for (const k of BOOST_KEYS) boost[k] = Math.min(MAX_BOOST, boost[k]);
  return { expMultiplier: exp, cashMultiplier: cash, ...boost, names: running.map((e) => e.name) };
}

/**
 * True when the uncapped product of the running events' `key` (times the everyday rate `base`, D-036..D-038) passes MAX_BOOST
 * (the console says the cap cut it).
 */
export function boostCapped(events: readonly LiveEvent[], now: number, key: BoostKey, base = 1): boolean {
  return events.filter((e) => isRunning(e, now)).reduce((p, e) => p * e[key], base) > MAX_BOOST;
}

export function sameBoost(a: EventBoost, b: EventBoost): boolean {
  return a.expMultiplier === b.expMultiplier && a.cashMultiplier === b.cashMultiplier && BOOST_KEYS.every((k) => a[k] === b[k]) &&
    a.names.join("\n") === b.names.join("\n");
}

/**
 * SYS-platform-beta/everyday-rates: the rate a drop / spawn / regen hook uses = the operator's everyday rate (D-036..D-038)
 * times the running events' boost (D-031..D-033), capped at MAX_BOOST. A stub world without either reads as 1 (vanilla).
 */
export function everydayRate(world: { operatorOptions?: Partial<OperatorOptions>; eventBoost?: Partial<EventBoost> }, key: BoostKey): number {
  const r = (world.operatorOptions?.[key] ?? 1) * (world.eventBoost?.[key] ?? 1);
  return r === 1 ? 1 : Math.min(MAX_BOOST, r);
}

/** A bar scaled by a rate, floored, at most 100; a non-zero bar never falls to 0 (ADR-0014 §7, rates below 1). */
function scaledBar(bar: number, mult: number): number {
  return mult === 1 || bar <= 0 ? bar : Math.min(100, Math.max(1, Math.floor(bar * mult)));
}

/**
 * D-031 / D-036: a drop slot's chance under the drop rate. The slot still draws `roll(1,99)` and compares (spawn.ts), so
 * only the bar moves; 100 and up always drops, a non-zero chance stays at least 1. x1 returns the chance unchanged.
 */
export function boostedDropChance(chance: number, mult: number): number {
  return scaledBar(chance, mult);
}

/** D-032 / D-037: a room's regen delay in minutes over the spawn rate (rounded up, at least 1; a rate below 1 lengthens it). x1 unchanged. */
export function boostedRegenDelay(minutes: number, mult: number): number {
  return mult === 1 ? minutes : Math.max(1, Math.ceil(minutes / mult));
}

/** D-032 / D-037: a create-pass odds bar (`bar > roll(1,99)` spawns) times the spawn rate, at most 100, at least 1. x1 unchanged. */
export function boostedSpawnBar(bar: number, mult: number): number {
  return scaledBar(bar, mult);
}

/** D-033 / D-038: a regen amount; only a gain is scaled (floored, at least 1), a zero or a loss is vanilla. x1 unchanged. */
export function boostedRegen(amount: number, mult: number): number {
  return mult === 1 || amount <= 0 ? amount : Math.max(1, Math.floor(amount * mult));
}

/**
 * The rates every award reads: the operator's times the events', capped at MAX_MULTIPLIER (drops, spawns and regen at
 * MAX_BOOST, `everydayRate`). The banner is the operator's
 * label when set, else the running events' names (cut to MAX_BANNER_LABEL).
 */
export function effectiveOperatorOptions(base: OperatorOptions, boost: EventBoost): OperatorOptions {
  if (boost.names.length === 0) return base;
  const cap = (n: number): number => Math.min(MAX_MULTIPLIER, n);
  let banner = base.bannerLabel;
  if (banner === "") {
    banner = boost.names.join(" + ");
    if (banner.length > MAX_BANNER_LABEL) banner = `${banner.slice(0, MAX_BANNER_LABEL - 3).trimEnd()}...`;
  }
  return {
    ...base,
    expMultiplier: cap(base.expMultiplier * boost.expMultiplier),
    cashMultiplier: cap(base.cashMultiplier * boost.cashMultiplier),
    dropMultiplier: everydayRate({ operatorOptions: base, eventBoost: boost }, "dropMultiplier"),
    spawnMultiplier: everydayRate({ operatorOptions: base, eventBoost: boost }, "spawnMultiplier"),
    regenMultiplier: everydayRate({ operatorOptions: base, eventBoost: boost }, "regenMultiplier"),
    bannerLabel: banner,
  };
}

export const MINUTE_MS = 60_000;
/** The longest event: 30 days. */
export const MAX_EVENT_MINUTES = 30 * 24 * 60;
/** The furthest ahead an event may be scheduled: one year. */
export const MAX_SCHEDULE_AHEAD_MS = 365 * 24 * 60 * MINUTE_MS;
/** A start this far in the past still counts as "now" (the console's clock and the server's may differ a little). */
export const START_SLACK_MS = 5 * MINUTE_MS;

/** The console's request: `startAt` omitted = now; `minutes` = how long it runs. */
export interface EventSpec {
  name?: unknown;
  startAt?: unknown;
  minutes?: unknown;
  expMultiplier?: unknown;
  cashMultiplier?: unknown;
  dropMultiplier?: unknown;
  spawnMultiplier?: unknown;
  regenMultiplier?: unknown;
}

/** A checked event (no id yet), or the reason it was refused, in the console's words. */
export function checkEventSpec(spec: EventSpec, now: number): Omit<LiveEvent, "id"> | { error: string } {
  const name = typeof spec.name === "string" ? cleanBannerLabel(spec.name) : null;
  if (name === null || name === "") return { error: `The event needs a name of 1 to ${MAX_BANNER_LABEL} characters.` };
  const effects = checkEffects(spec);
  if ("error" in effects) return effects;
  const minutes = spec.minutes;
  if (typeof minutes !== "number" || !Number.isInteger(minutes) || minutes < 1 || minutes > MAX_EVENT_MINUTES) {
    return { error: `The event must last 1 minute to ${MAX_EVENT_MINUTES / (24 * 60)} days.` };
  }
  let startAt = now;
  if (spec.startAt !== undefined && spec.startAt !== null) {
    if (typeof spec.startAt !== "number" || !Number.isFinite(spec.startAt)) return { error: "The start time is not a valid time." };
    if (spec.startAt < now - START_SLACK_MS) return { error: "The start time is in the past." };
    if (spec.startAt > now + MAX_SCHEDULE_AHEAD_MS) return { error: "The start time is more than a year away." };
    startAt = Math.max(now, Math.floor(spec.startAt));
  }
  return { name, startAt, endAt: startAt + minutes * MINUTE_MS, ...effects };
}

/** The effects of an event or preset spec, or the refusal: rates in (0, MAX_MULTIPLIER], boosts in [1, MAX_BOOST], one changed. */
export function checkEffects(spec: EventSpec): EventEffects | { error: string } {
  const exp = spec.expMultiplier ?? 1;
  const cash = spec.cashMultiplier ?? 1;
  if (!validMultiplier(exp) || !validMultiplier(cash)) return { error: `A rate must be above 0 and at most ${MAX_MULTIPLIER}.` };
  const boosts = { dropMultiplier: 1, spawnMultiplier: 1, regenMultiplier: 1 };
  for (const k of BOOST_KEYS) {
    const v = spec[k] ?? 1;
    if (!validBoost(v)) return { error: `A boost must be from 1 to ${MAX_BOOST}.` };
    boosts[k] = v;
  }
  if (exp === 1 && cash === 1 && BOOST_KEYS.every((k) => boosts[k] === 1)) return { error: "The event must change at least one rate." };
  return { expMultiplier: exp, cashMultiplier: cash, ...boosts };
}

/** A saved event the operator starts again from the console (SYS-platform-beta/live-events-more-effects: presets). */
export interface EventPreset extends EventEffects {
  id: number;
  name: string;
  minutes: number;
  /** SYS-platform-beta/console-events-recurring: a preset may keep its repeat (world/eventSeries.ts); both or neither. */
  repeatDays?: number;
  startMinute?: number;
}

export interface PresetSpec extends EventSpec {
  minutes?: unknown;
}

/** A checked preset (no id), or the refusal in the console's words. */
export function checkPresetSpec(spec: PresetSpec): Omit<EventPreset, "id"> | { error: string } {
  const name = typeof spec.name === "string" ? cleanBannerLabel(spec.name) : null;
  if (name === null || name === "") return { error: `The preset needs a name of 1 to ${MAX_BANNER_LABEL} characters.` };
  const effects = checkEffects(spec);
  if ("error" in effects) return effects;
  const minutes = spec.minutes;
  if (typeof minutes !== "number" || !Number.isInteger(minutes) || minutes < 1 || minutes > MAX_EVENT_MINUTES) {
    return { error: `The preset must last 1 minute to ${MAX_EVENT_MINUTES / (24 * 60)} days.` };
  }
  return { name, minutes, ...effects };
}

/** The most presets kept; saving one more is refused. */
export const MAX_PRESETS = 20;

/** "2 hours", "1 hour 30 minutes", "3 days 4 hours", "45 minutes": two units at most, minutes rounded up. */
export function describeDuration(ms: number): string {
  let min = Math.max(1, Math.ceil(ms / MINUTE_MS));
  const days = Math.floor(min / (24 * 60));
  min -= days * 24 * 60;
  const hours = Math.floor(min / 60);
  min -= hours * 60;
  const unit = (n: number, word: string): string => `${n} ${word}${n === 1 ? "" : "s"}`;
  const parts: string[] = [];
  if (days) parts.push(unit(days, "day"));
  if (hours) parts.push(unit(hours, "hour"));
  if (min && !days) parts.push(unit(min, "minute"));
  return parts.join(" ");
}

function fmtRate(n: number): string {
  return `x${Number.isInteger(n) ? n : Number(n.toFixed(2))}`;
}

/** The words each effect goes by in the notices (player-facing host text). */
export const EFFECT_WORDS: Record<keyof EventEffects, string> = {
  expMultiplier: "experience",
  cashMultiplier: "coins",
  dropMultiplier: "item drops",
  spawnMultiplier: "monster spawns",
  regenMultiplier: "health and mana regeneration",
};

/** "experience x2 and coins x1.5", "experience x2, item drops x2 and monster spawns x1.5": only what the event changes. */
export function describeEffects(e: Partial<EventEffects>): string {
  const parts: string[] = [];
  for (const k of ["expMultiplier", "cashMultiplier", ...BOOST_KEYS] as const) {
    const v = e[k];
    if (v !== undefined && v !== 1) parts.push(`${EFFECT_WORDS[k]} ${fmtRate(v)}`);
  }
  return parts.length <= 1 ? parts.join("") : `${parts.slice(0, -1).join(", ")} and ${parts[parts.length - 1]}`;
}

const cap1 = (s: string): string => s.charAt(0).toUpperCase() + s.slice(1);

/** Broadcast when the event begins. */
export function eventStartNotice(e: LiveEvent, now: number): string {
  return `*** ${e.name} has begun! ${cap1(describeEffects(e))} for the next ${describeDuration(e.endAt - now)}. ***`;
}

/** Told to a player who enters the game while the event runs. */
export function eventRunningNotice(e: LiveEvent, now: number): string {
  return `*** ${e.name} is on: ${describeEffects(e)} for ${describeDuration(e.endAt - now)} more. ***`;
}

/** Broadcast this many seconds before the end (an event shorter than the mark skips it). */
export const EVENT_WARN_AT_SEC = [600, 60] as const;

export function eventWarnNotice(e: LiveEvent, secondsLeft: number): string {
  return `*** ${e.name} ends in ${describeDuration(secondsLeft * 1000)}. ***`;
}

export function eventEndNotice(e: LiveEvent): string {
  return `*** ${e.name} has ended. ***`;
}

/**
 * Which notices are due, once a loop second. The server seeds it at boot with the events already running (nobody is in
 * the game to tell), so a restart never re-announces a start; an event whose whole window passed while the server was
 * down is never announced.
 */
export class EventAnnouncer {
  private started = new Set<number>();
  private ended = new Set<number>();
  private warned = new Map<number, Set<number>>();

  /** Mark the running events as already announced (boot). */
  seed(events: readonly LiveEvent[], now: number): void {
    for (const e of events) {
      if (now >= e.endAt) this.ended.add(e.id);
      else if (e.startAt <= now) this.markStarted(e, now);
    }
  }

  private markStarted(e: LiveEvent, now: number): void {
    this.started.add(e.id);
    // A mark already passed (a short event, or a boot mid-event) is never sent late.
    const left = Math.ceil((e.endAt - now) / 1000);
    this.warned.set(e.id, new Set(EVENT_WARN_AT_SEC.filter((t) => left <= t)));
  }

  /** The notices due at `now`, in order (ends before starts, so a back-to-back pair reads in time order). */
  step(events: readonly LiveEvent[], now: number): string[] {
    const ends: string[] = [];
    const rest: string[] = [];
    for (const e of [...events].sort((a, b) => a.startAt - b.startAt || a.id - b.id)) {
      if (this.ended.has(e.id)) continue;
      if (now >= e.endAt) {
        this.ended.add(e.id);
        if (this.started.has(e.id)) ends.push(eventEndNotice(e));
        continue;
      }
      if (now < e.startAt) continue;
      if (!this.started.has(e.id)) {
        this.markStarted(e, now);
        rest.push(eventStartNotice(e, now));
        continue;
      }
      const left = Math.ceil((e.endAt - now) / 1000);
      const done = this.warned.get(e.id)!;
      // The nearest mark passed (a loop that jumped past 10 minutes and 1 minute sends only the 1-minute one).
      const due = EVENT_WARN_AT_SEC.filter((t) => left <= t && !done.has(t));
      if (due.length) {
        const mark = Math.min(...due);
        for (const t of EVENT_WARN_AT_SEC) if (t >= mark) done.add(t);
        rest.push(eventWarnNotice(e, mark));
      }
    }
    return [...ends, ...rest];
  }

  /** A cancelled upcoming event is forgotten. */
  forget(id: number): void {
    this.started.delete(id);
    this.ended.delete(id);
    this.warned.delete(id);
  }
}
