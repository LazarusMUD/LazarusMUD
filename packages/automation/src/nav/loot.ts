/**
 * What a loop picks up in a cleared room (`SYS-platform-beta/nav-loot-pickup`, spec
 * `mmud/docs/systems/client-navigation.md` §10): the coins, then the items on the account's list, while the
 * carried weight stays at or under the player's limit. Pure: the runner sends the commands.
 *
 * The weights are the engine's (`commands/get.ts`, `commands/move.ts`): an item weighs its `items.json` weight; coins
 * weigh a third each, per denomination, rounded down (`coinWeight`). Encumbrance is `trunc(carried * 100 / max)`
 * (`player/formulas.ts` encumbrancePercent), and under 33% a fighter gets the accuracy and dodge bonus
 * (`combat/fighter.ts`, F-029/F-064), so the default limit is 32%.
 */
import { coinEntry, getWord, type Denomination } from "../model/currency.js";

export interface Purse {
  copper: number;
  silver: number;
  gold: number;
  platinum: number;
  runic: number;
}

/** `i`'s encumbrance line (carried/max) (the engine's `self` push). */
export interface Weight {
  carried: number;
  max: number;
}

export interface LootPlan {
  /** `get` lines, coins first (most valuable first), then listed items. */
  commands: string[];
  /** Something wanted stayed on the floor for the weight limit. */
  overLimit: boolean;
  /** Something wanted stayed on the floor only for the room `keep` holds (it fits the limit): not over the limit. */
  kept?: true;
}

/** No coin type left on the floor: every coin is picked up (the default). */
export const NO_COINS: ReadonlySet<Denomination> = new Set();

/** Highest value first, so a near-full pack takes runic over copper. */
const COINS: readonly (keyof Purse)[] = ["runic", "platinum", "gold", "silver", "copper"];

/**
 * A "You notice" entry as name and count: the engine prints a stack as "N name" with the name unpluralised
 * (`commands/look.ts`, F-002).
 */
export function groundEntry(entry: string): { name: string; count: number } {
  const m = entry.match(/^(\d+)\s+(.+)$/);
  return m ? { name: m[2], count: parseInt(m[1], 10) } : { name: entry, count: 1 };
}

/**
 * The coin type of a ground entry (a count plus a coin name, as in), or undefined for an item. The word is `get`'s currency word
 * (`currency.ts` getWord: "r" for runic coins, or a word of the server's USRCURNM name); a name `get` can't take is skipped.
 */
function coinOf(entry: string): { key: keyof Purse; letter: string; count: number } | undefined {
  const c = coinEntry(entry);
  const letter = c && getWord(c.key);
  return c && letter ? { key: c.key, letter, count: c.count } : undefined;
}

/**
 * The most a player may carry and stay at or under `limit`%: the largest W with trunc(W * 100 / max) <= limit, and never
 * past `max` itself: the game takes a pick-up or buy up to exactly 100% and refuses only past it (s644 capture).
 */
export function carryCap(max: number, limit: number): number {
  return Math.min(max, Math.ceil(((limit + 1) * max) / 100) - 1);
}

/**
 * Per-item carry limits (`SYS-platform-beta/nav-loot-limits`, owner 2026-10-24: one black star key, staves unlimited):
 * the most of a listed item to hold, and how many the player holds now.
 */
export interface ItemLimits {
  limits: ReadonlyMap<string, number>;
  have: (name: string) => number;
}

/** Room held free under the carry limit for an item still to be fetched (lower-case name, its weight). */
export interface Keep {
  item: string;
  weight: number;
}

/**
 * The pickups for a cleared room. Without the weight or the purse (an engine that doesn't push them) coins are taken
 * whole, as before the limit, and listed items unchecked. `skip` holds item names already refused in this room.
 * An item at its own limit is left without counting as over the weight limit. `leave` holds the coin types the player
 * leaves on the floor (the travel settings' `leaveCoins`, loop-coin-pickup-leave-coins): never picked up, never over the limit.
 * `keep` is room held free under the limit for the items still to be fetched (nav-key-trip-carry-room: a key trip's keys, so
 * the coins and loot its fights drop don't fill the pack and leave a key refused); each kept item may use the room kept for it.
 */
export function planLoot(
  ground: readonly string[],
  wanted: ReadonlySet<string>,
  itemWeight: ReadonlyMap<string, number>,
  weight: Weight | null,
  purse: Purse | null,
  limit: number,
  skip: ReadonlySet<string> = new Set(),
  counts: ItemLimits = { limits: new Map(), have: () => 0 },
  leave: ReadonlySet<Denomination> = NO_COINS,
  keep: readonly Keep[] = [],
): LootPlan {
  const commands: string[] = [];
  let overLimit = false;
  let kept = false;
  const known = weight && weight.max > 0 && purse;
  // `room` is what is left under the limit; `heldBack` of it is kept for `keep`'s items until each is taken.
  let room = known ? carryCap(weight.max, limit) - weight.carried : Infinity;
  const keeping = new Map(known ? keep.map((k) => [k.item, k.weight] as const) : []);
  let heldBack = [...keeping.values()].reduce((a, b) => a + b, 0);
  const held = purse ? { ...purse } : null;

  const piles = new Map<keyof Purse, { letter: string; count: number }>();
  for (const entry of ground) {
    const c = coinOf(entry);
    if (c) piles.set(c.key, { letter: c.letter, count: (piles.get(c.key)?.count ?? 0) + c.count });
  }
  for (const key of COINS) {
    const pile = piles.get(key);
    if (!pile || leave.has(key)) continue;
    let n = pile.count;
    if (known && held) {
      // n coins on top of `have` weigh floor((have + n) / 3) - floor(have / 3).
      const have = held[key];
      const most = (free: number) => (free < 0 ? 0 : 3 * (Math.floor(have / 3) + free) + 2 - have);
      if (n > most(room - heldBack)) {
        if (n > most(room)) overLimit = true;
        else kept = true;
        n = Math.max(0, most(room - heldBack));
      }
      room -= Math.floor((have + n) / 3) - Math.floor(have / 3);
      held[key] = have + n;
    }
    if (n > 0) commands.push(`g ${n} ${pile.letter}`);
  }

  for (const entry of ground) {
    if (coinEntry(entry)) continue;
    const { name, count } = groundEntry(entry);
    const lower = name.toLowerCase();
    if (!wanted.has(lower) || skip.has(lower)) continue;
    const w = itemWeight.get(lower) ?? 0;
    const cap = counts.limits.get(lower);
    const take = cap === undefined ? count : Math.min(count, Math.max(0, cap - counts.have(lower) - commands.filter((c) => c === `get ${name}`).length));
    // A kept item itself may use the room kept for it.
    const mine = keeping.get(lower);
    if (mine !== undefined) {
      heldBack -= mine;
      keeping.delete(lower);
    }
    for (let i = 0; i < take; i++) {
      if (w > room - heldBack) {
        if (w > room) overLimit = true;
        else kept = true;
        break;
      }
      room -= w;
      commands.push(`get ${name}`);
    }
  }
  return kept ? { commands, overLimit, kept: true } : { commands, overLimit };
}

/** Copper per coin, copper .. runic (engine `commands/currency.ts` MULTIPLIERS). */
const WITHDRAW_UNITS = [1, 10, 100, 10_000, 1_000_000] as const;

/**
 * The weight a bank `withdraw` of `copper` adds. The engine adds the copper to the wallet and runs `cleanupCurrency`
 * (`commands/bank.ts` withdrawCommand -> `commands/currency.ts` addCopper), which folds the whole wallet up into the largest
 * coins (each step capped at 5000, as the DLL), so what arrives is the rebalanced wallet, not `copper` copper coins.
 * Each pile weighs floor(count / 3) (the same coin weight `planLoot` uses).
 */
export function withdrawWeight(purse: Purse, copper: number): number {
  const pile = (n: number) => Math.floor(n / 3);
  const before = pile(purse.runic) + pile(purse.platinum) + pile(purse.gold) + pile(purse.silver) + pile(purse.copper);
  let c = purse.copper + copper;
  let s = purse.silver;
  let g = purse.gold;
  let p = purse.platinum;
  let r = purse.runic;
  const carry = (src: number, unit: number): [number, number] => {
    const n = Math.min(Math.floor(src / unit), 5000);
    return [src - n * unit, n];
  };
  let n: number;
  [c, n] = carry(c, WITHDRAW_UNITS[4]); r += n;
  [c, n] = carry(c, WITHDRAW_UNITS[3]); p += n;
  [c, n] = carry(c, WITHDRAW_UNITS[2]); g += n;
  [c, n] = carry(c, WITHDRAW_UNITS[1]); s += n;
  [s, n] = carry(s, 10); g += n;
  [g, n] = carry(g, 100); p += n;
  [p, n] = carry(p, 100); r += n;
  return pile(r) + pile(p) + pile(g) + pile(s) + pile(c) - before;
}

/**
 * The most of a `copper` withdrawal that leaves the character able to move (owner s630: a withdraw may pass the pickup cap
 * but never 100% encumbrance). The whole amount when the weight or purse isn't known (as `planLoot`'s unknown case).
 */
export function withdrawFit(copper: number, purse: Purse | null, weight: Weight | null): number {
  if (!purse || !weight || weight.max <= 0 || copper <= 0) return copper;
  const fits = (n: number) => weight.carried + withdrawWeight(purse, n) <= weight.max;
  if (fits(copper)) return copper;
  let lo = 0;
  let hi = copper;
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2);
    if (fits(mid)) lo = mid;
    else hi = mid - 1;
  }
  return lo;
}
