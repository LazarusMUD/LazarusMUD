import { formatCopper } from "../model/currency.js";
import type { LoopDrops } from "../model/serverOptions.js";

/**
 * What a character's own loop runs earned (`SYS-platform-beta/loop-yield-stats`, owner 2026-10-25: measured, per
 * character, nothing pre-computed). Every number is what the game printed to this character during the run: the
 * experience of its kills, the coins and items it picked up (the stream matchers' session tallies). An item counts as
 * coin at the price a shop quoted this character for it (its own APPRAISE or SELL, `priceQuotes`); one never quoted
 * stays an item (SYS-platform-beta/loop-yield-loot-value).
 */

/** A run shorter than this is noise and isn't recorded. */
// cap: internal: a run under a minute is a start and stop, not play; no map data bears on it
export const MIN_RUN_MS = 60_000;
/** Below this much total time a loop row shows raw totals, not per-hour rates. */
// cap: screen: a per-hour rate from a few minutes of play overstates; totals until then
export const MIN_RATE_MS = 5 * 60_000;
/** Runs kept per loop and character, newest first. */
// cap: storage: runs kept per loop and character (~200 B each)
export const MAX_RUNS = 20;

export interface YieldRun {
  /** When the run ended (epoch ms). */
  at: number;
  /** Time spent running (ms). */
  ms: number;
  xp: number;
  /** Coins picked up, as copper. */
  copper: number;
  /** Items picked up, by lower-case name. */
  items: Record<string, number>;
  /**
   * Monsters killed (the experience-gain lines, `sessionKills`). Runs saved before ux-loop-row-danger-drops have none
   * and the per-kill line leaves them out.
   */
  kills?: number;
}

/** The game state's running tallies a run's gains are read from. */
export interface YieldSnapshot {
  xp: number;
  kills: number;
  copper: number;
  loot: Readonly<Record<string, number>>;
}

/** One run in progress: time counts only while the runner is running; the gains are the tallies' change since the start. */
export class RunTracker {
  private ms = 0;
  private last: number;
  private running = true;
  private latest: YieldSnapshot;

  constructor(private readonly base: YieldSnapshot, now: number) {
    this.last = now;
    this.latest = base;
  }

  /** Notes the runner's state and the tallies as of `now`. */
  sample(running: boolean, now: number, snap: YieldSnapshot): void {
    if (this.running) this.ms += Math.max(0, now - this.last);
    this.running = running;
    this.last = now;
    this.latest = snap;
  }

  /** The finished run, or null when it ran under {@link MIN_RUN_MS}. */
  finish(now: number): YieldRun | null {
    this.sample(false, now, this.latest);
    if (this.ms < MIN_RUN_MS) return null;
    const items: Record<string, number> = {};
    for (const [name, n] of Object.entries(this.latest.loot)) {
      const got = n - (this.base.loot[name] ?? 0);
      if (got > 0) items[name] = got;
    }
    return { at: now, ms: this.ms, xp: Math.max(0, this.latest.xp - this.base.xp), kills: Math.max(0, this.latest.kills - this.base.kills), copper: Math.max(0, this.latest.copper - this.base.copper), items };
  }
}

/** A loop's history with `run` added, newest first, bounded. */
export function addRun(history: readonly YieldRun[], run: YieldRun): YieldRun[] {
  return [run, ...history].slice(0, MAX_RUNS);
}

export interface YieldSummary {
  runs: number;
  ms: number;
  xp: number;
  copper: number;
  items: Record<string, number>;
  /** Kills and items over the runs that counted kills only, so the per-kill line never mixes in older runs. */
  perKill: { kills: number; items: Record<string, number> };
}

export function summarize(history: readonly YieldRun[]): YieldSummary | null {
  if (history.length === 0) return null;
  const out: YieldSummary = { runs: history.length, ms: 0, xp: 0, copper: 0, items: {}, perKill: { kills: 0, items: {} } };
  for (const r of history) {
    out.ms += r.ms;
    out.xp += r.xp;
    out.copper += r.copper;
    for (const [k, n] of Object.entries(r.items)) out.items[k] = (out.items[k] ?? 0) + n;
    if (r.kills === undefined) continue;
    out.perKill.kills += r.kills;
    for (const [k, n] of Object.entries(r.items)) out.perKill.items[k] = (out.perKill.items[k] ?? 0) + n;
  }
  return out;
}

const count = (n: number): string => (n >= 10_000 ? `${Math.round(n / 1000)}k` : n >= 1000 ? `${Math.round(n / 100) / 10}k` : String(Math.round(n)));

function duration(ms: number): string {
  const min = ms / 60_000;
  return min >= 60 ? `${Math.round(min / 6) / 10} h` : `${Math.round(min)} min`;
}

/**
 * The row's figures: "You: 38k exp/hr · 1.2p/hr (3 runs, 2.1 h)" once the character has spent 5 minutes on the loop, else
 * the raw totals "You: 4200 exp · 35g (1 run, 3 min)". A figure that is zero is left out.
 */
export function yieldLine(s: YieldSummary, prices: Readonly<Record<string, number>> = {}): string {
  const rate = s.ms >= MIN_RATE_MS;
  const per = (v: number) => (v / s.ms) * 3_600_000;
  const parts: string[] = [];
  const loot = lootValue(s.items, prices);
  const coin = s.copper + loot.copper;
  if (s.xp > 0) parts.push(rate ? `${count(per(s.xp))} exp/hr` : `${count(s.xp)} exp`);
  if (coin > 0) parts.push(`${rate ? `${formatCopper(per(coin))}/hr` : formatCopper(coin)}${loot.copper > 0 ? " incl. loot" : ""}`);
  if (loot.unpriced > 0) parts.push(`${loot.unpriced} item${loot.unpriced === 1 ? "" : "s"} unpriced`);
  const what = parts.length ? parts.join(" · ") : "nothing earned";
  return `You: ${what} (${s.runs} run${s.runs === 1 ? "" : "s"}, ${duration(s.ms)})`;
}

/**
 * Looted items at the copper a shop quoted this character for each (lower-cased names, as `sessionLoot` keys them); the
 * count of items never quoted. Appraise one at a shop that buys it to price it.
 */
export function lootValue(items: Readonly<Record<string, number>>, prices: Readonly<Record<string, number>>): { copper: number; unpriced: number } {
  let copper = 0;
  let unpriced = 0;
  for (const [name, n] of Object.entries(items)) {
    const each = prices[name.toLowerCase()];
    if (each === undefined) unpriced += n;
    else copper += each * n;
  }
  return { copper, unpriced };
}

/** Items as "oaken staff ×3, club", most first. */
export function itemsLine(items: Readonly<Record<string, number>>): string {
  return Object.entries(items).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .map(([name, n]) => (n > 1 ? `${name} ×${n}` : name)).join(", ");
}

export interface DropRow {
  item: string;
  /** Percent per kill. */
  chance: number;
}

export interface DropsView {
  /**
   * This character's own runs on the loop: "severed arm: 3 in 214 kills" once its runs counted kills, else "Looted: ...";
   * null when there is none or the option is off.
   */
  looted: string | null;
  /** "druid: oaken staff 5%" per monster with drops; only in `data` mode. */
  perMonster: string[];
}

/**
 * What a loop row may say about drops (`SYS-platform-beta/loop-drops-option`): `off` nothing; `seen` only what this
 * character looted on the loop; `data` that plus each monster's drops with chances (the engine's `drops` answer). A
 * chance is shown only in `data`, so the client never says more than the sysop allowed.
 *
 * SYS-platform-beta/ux-loop-row-danger-drops (main s553, option A): the own-history line counts items against the loop's
 * kills, never the data files. The game tells the killer only the coins a monster drops (the coin-drop line; engine combat/combatEvents.ts `monsterKillLines`), so an item is never credited to a monster: the line names
 * the item and the loop's kills, not the monster.
 */
export function dropsView(
  mode: LoopDrops,
  own: YieldSummary | null | undefined,
  monsters: readonly string[],
  data: Readonly<Record<string, readonly DropRow[]>>,
): DropsView {
  if (mode === "off") return { looted: null, perMonster: [] };
  const line = ownLine(own);
  if (mode === "seen") return { looted: line, perMonster: [] };
  const perMonster: string[] = [];
  const seen = new Set<string>();
  for (const m of monsters) {
    const key = m.toLowerCase();
    const rows = data[key];
    if (seen.has(key) || !rows?.length) continue;
    seen.add(key);
    perMonster.push(`${key}: ${rows.map((r) => `${r.item} ${Math.round(r.chance * 10) / 10}%`).join(", ")}`);
  }
  return { looted: line, perMonster };
}

/** "severed arm: 3, club: 1 in 214 kills" from the runs that counted kills; else "Looted: ..." (older runs only). */
function ownLine(own: YieldSummary | null | undefined): string | null {
  if (!own) return null;
  const { kills, items } = own.perKill;
  if (kills > 0 && Object.keys(items).length) return `${perKillItems(items)} in ${kills.toLocaleString("en-US")} ${kills === 1 ? "kill" : "kills"}`;
  return Object.keys(own.items).length ? `Looted: ${itemsLine(own.items)}` : null;
}

const perKillItems = (items: Readonly<Record<string, number>>): string =>
  Object.entries(items).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([name, n]) => `${name}: ${n}`).join(", ");

// ─── Storage: per account, by character, by loop ───

export type YieldStore = Record<string, Record<string, YieldRun[]>>;

export const yieldKey = (account: string) => `lazarusmud.yields.${account}`;

const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) && v >= 0 ? v : null);

function parseRun(raw: unknown): YieldRun | null {
  if (typeof raw !== "object" || raw === null) return null;
  const r = raw as Record<string, unknown>;
  const at = num(r.at), ms = num(r.ms), xp = num(r.xp), copper = num(r.copper);
  if (at === null || ms === null || xp === null || copper === null) return null;
  const items: Record<string, number> = {};
  if (typeof r.items === "object" && r.items !== null) for (const [k, n] of Object.entries(r.items)) if (num(n) !== null && (n as number) > 0) items[k] = n as number;
  const kills = num(r.kills);
  return kills === null ? { at, ms, xp, copper, items } : { at, ms, xp, copper, items, kills };
}

/** The account's stored runs; empty when storage is missing, blocked or holds something else. */
export function loadYields(account: string | null, storage: () => Storage): YieldStore {
  const out: YieldStore = {};
  if (!account) return out;
  try {
    const raw = JSON.parse(storage().getItem(yieldKey(account)) ?? "{}");
    for (const [who, loops] of Object.entries(raw ?? {})) {
      if (typeof loops !== "object" || loops === null) continue;
      for (const [id, list] of Object.entries(loops)) {
        if (!Array.isArray(list)) continue;
        const runs = list.map(parseRun).filter((r): r is YieldRun => !!r).slice(0, MAX_RUNS);
        if (runs.length) (out[who.toLowerCase()] ??= {})[id] = runs;
      }
    }
  } catch {
    // Storage blocked or garbled: no history.
  }
  return out;
}

export function saveYields(account: string | null, store: YieldStore, storage: () => Storage): void {
  if (!account) return;
  try {
    storage().setItem(yieldKey(account), JSON.stringify(store));
  } catch {
    // Storage full or blocked: the figures last this session.
  }
}

/**
 * SYS-platform-beta/client-settings-clear-controls: a character's run history (all loops) is kept under this many bytes of
 * JSON, half the server's 256 KiB a part, so it always syncs (`storage/serverSettings.ts`, part `yields`). The other
 * synced parts are bounded by the game's content (`storage/partBounds.test.ts`); this one grows with play.
 */
export const YIELD_BUDGET_BYTES = 128 * 1024;
const jsonBytes = (v: unknown) => new TextEncoder().encode(JSON.stringify(v)).length;

/** The character's history with its oldest runs (across loops) dropped until it fits `budget`; loops left empty go. */
export function trimHistory(loops: Readonly<Record<string, YieldRun[]>>, budget = YIELD_BUDGET_BYTES): Record<string, YieldRun[]> {
  if (jsonBytes(loops) <= budget) return { ...loops };
  const out: Record<string, YieldRun[]> = Object.fromEntries(Object.entries(loops).map(([id, runs]) => [id, [...runs]]));
  while (jsonBytes(out) > budget) {
    let oldest: string | null = null;
    for (const [id, runs] of Object.entries(out)) if (runs.length && (oldest === null || runs[runs.length - 1].at < out[oldest][out[oldest].length - 1].at)) oldest = id;
    if (oldest === null) break;
    out[oldest].pop();
    if (out[oldest].length === 0) delete out[oldest];
  }
  return out;
}

/** The store with `run` added to this character's history on `loopId`, kept within the byte budget. */
export function recordRun(store: YieldStore, who: string, loopId: string, run: YieldRun): YieldStore {
  const key = who.toLowerCase();
  return { ...store, [key]: trimHistory({ ...store[key], [loopId]: addRun(store[key]?.[loopId] ?? [], run) }) };
}

// ─── Shop quotes: per account, by character (SYS-platform-beta/loop-yield-loot-value) ───

/** Item (lower-cased) → copper, the latest quote this character was given. */
export type PriceStore = Record<string, Record<string, number>>;

export const pricesKey = (account: string) => `lazarusmud.prices.${account}`;

export function loadPrices(account: string | null, storage: () => Storage): PriceStore {
  const out: PriceStore = {};
  if (!account) return out;
  try {
    const raw = JSON.parse(storage().getItem(pricesKey(account)) ?? "{}");
    for (const [who, items] of Object.entries(raw ?? {})) {
      if (typeof items !== "object" || items === null) continue;
      for (const [name, v] of Object.entries(items)) if (num(v) !== null) (out[who.toLowerCase()] ??= {})[name.toLowerCase()] = v as number;
    }
  } catch {
    // Storage blocked or garbled: nothing priced yet.
  }
  return out;
}

export function savePrices(account: string | null, store: PriceStore, storage: () => Storage): void {
  if (!account) return;
  try {
    storage().setItem(pricesKey(account), JSON.stringify(store));
  } catch {
    // Storage full or blocked: the quotes last this session.
  }
}

/** The store with this character's new quotes merged in, or the same store when nothing changed. */
export function mergeQuotes(store: PriceStore, who: string, quotes: Readonly<Record<string, number>>): PriceStore {
  const key = who.toLowerCase();
  const mine = store[key] ?? {};
  if (Object.entries(quotes).every(([k, v]) => mine[k] === v)) return store;
  return { ...store, [key]: { ...mine, ...quotes } };
}
