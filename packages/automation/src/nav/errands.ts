/**
 * SYS-platform-beta/client-runner-pure-modules slice 3: the errand phase's "is it due" reads (bank, top-up, trade, kit,
 * training) as pure functions over a plain input. `TravelRunner` keeps every trip and latch: it builds the input from its
 * own state and applies the `reset` a read returns (the latch that clears once its trigger is gone), so the reads hold no
 * state and the decision tables test them alone.
 */
import { carryCap, type Weight } from "./loot.js";
import type { ReasonWords } from "../automation/reasons.js";

/** A due read: `due` = set out now; `reset` = clear the errand's done latch (its trigger has gone away). */
export interface Due {
  due: boolean;
  reset: boolean;
}

/** Whole-percent encumbrance, or null when the weight isn't known (no `max`). */
export function encumbrancePct(weight: Weight | null | undefined): number | null {
  return weight && weight.max > 0 ? Math.trunc((weight.carried * 100) / weight.max) : null;
}

/** The copper a bank trip leaves in the purse: the loop's lap tolls, or `bankKeep` gold if that is more (0 off a loop). */
export function floatCopper(onLoop: boolean, lapTolls: number, bankKeep: number): number {
  return onLoop ? Math.max(lapTolls, bankKeep * 100) : 0;
}

export interface BankIn {
  /** A loop with bank rooms. */
  loopBanks: boolean;
  /** Bank At (encumbrance %); 0 = off. */
  bankAt: number;
  /** A bank, training or trade trip already under way. */
  busy: boolean;
  bankDone: boolean;
  pct: number | null;
  copper: number;
  float: number;
}

/** A loop with `bankAt`, coins over the float, and encumbrance at the mark with no trip done since it was last under it. */
export function bankDue(i: BankIn): Due {
  const reset = i.pct !== null && i.pct < i.bankAt;
  const done = i.bankDone && !reset;
  const due = i.loopBanks && i.bankAt > 0 && !i.busy && !done && i.pct !== null && i.pct >= i.bankAt && i.copper > i.float;
  return { due, reset };
}

export interface TopUpIn {
  /** A loop with bank rooms, walking the loop leg, no bank or training trip, a purse read. */
  ready: boolean;
  /** The next step's toll (copper). */
  nextToll: number;
  lapTolls: number;
  copper: number;
  topUpDone: boolean;
  bankEmpty: boolean;
}

/**
 * The purse can't pay a lap's tolls (or the next step's), and no top-up trip has been made. A lap, not just the next toll:
 * past a toll the bank may be reachable only back through it (`SYS-platform-beta/nav-toll-topup-skipped`).
 */
export function topUpDue(i: TopUpIn): Due {
  if (!i.ready) return { due: false, reset: false };
  const toll = Math.max(i.nextToll, i.lapTolls);
  if (toll === 0) return { due: false, reset: false };
  if (i.copper >= toll) return { due: false, reset: true };
  return { due: !i.topUpDone && !i.bankEmpty, reset: false };
}

export interface TradeIn {
  /** A loop with no trip (trade, bank, training, buy, shop detour, key) under way. */
  free: boolean;
  /** Sell Over or Restock To set for anything. */
  rules: boolean;
  /** An inventory listing has been read. */
  carriedSeen: boolean;
  inCombat: boolean;
  tradeDone: boolean;
  /** The last trip failed long enough ago to try again (`Shops.retryTrade`); read only when something is due and `tradeDone` holds. */
  retry: () => boolean;
  /** Whether a shop can take or sell something due (`TravelRunner.tradeLines`); read only once the cheap checks pass. */
  lines: () => boolean;
}

/** A loop with something over Sell Over or under Restock To that a shop can take or sell, and no trip since nothing was, or a failed one due again. */
export function tradeDue(i: TradeIn): Due {
  if (!i.free || !i.rules || !i.carriedSeen || i.inCombat) return { due: false, reset: false };
  const due = i.lines();
  return { due: due && (!i.tradeDone || i.retry()), reset: !due };
}

/** The loot rows a shop trip reads (`LootList`). */
export interface TradeRules {
  limits?: ReadonlyMap<string, number>;
  sellOver?: ReadonlyMap<string, number>;
  restockTo?: ReadonlyMap<string, number>;
  restockAt?: ReadonlyMap<string, number>;
}

/** Whether a restock of `item` may start a trip: at or under its Restock At; with none, or one not under Restock To, any time. */
export function restockDue(rules: TradeRules, item: string, held: number): boolean {
  const at = rules.restockAt?.get(item);
  return at === undefined || at >= (rules.restockTo?.get(item) ?? 0) || held <= at;
}

/** The items to restock now, each with how many are missing up to Restock To and Pick Up's max. */
export function restocksDue(rules: TradeRules, carried: ReadonlyMap<string, number>): { item: string; lot: number }[] {
  return [...(rules.restockTo ?? [])].flatMap(([item, want]) => {
    const held = carried.get(item) ?? 0;
    const lot = Math.min(want, rules.limits?.get(item) ?? Infinity) - held;
    return lot > 0 && restockDue(rules, item, held) ? [{ item, lot }] : [];
  });
}

/** SYS-platform-beta/loot-restock-at-no-trip: the run line's words for a shop trip that is due and isn't made; `short`: the
 *  cause in few enough words that a phone's two rows hold it whole. */
export const tradeWaitWords = (line: string, why: string, short?: string): ReasonWords => ({ text: `can't ${line}: ${why}`, ...(short ? { short: `can't ${line}: ${short}` } : {}) });

/** A recorded path never leaves its rooms for a shop: what it leaves undone, or null with nothing due. */
export function pathTradeWait(rules: TradeRules, carried: ReadonlyMap<string, number>): ReasonWords | null {
  const buy = restocksDue(rules, carried)[0];
  const sell = [...(rules.sellOver ?? [])].find(([item, keep]) => (carried.get(item) ?? 0) > keep);
  const line = buy ? `buy ${buy.item}` : sell ? `sell ${sell[0]}` : null;
  return line === null ? null : tradeWaitWords(line, "a path makes no shop trips", "paths skip shops");
}

export interface KitIn {
  /** A loop with no buy, bank or training trip under way. */
  free: boolean;
  /** A kit item is left to see to (`TravelRunner.nextKit`). */
  next: boolean;
  /** The copper a kit buy was last found short of; null = never short. */
  kitPoor: number | null;
  copper: number;
}

/** A loop with a kit item to see to, no trip under way, and a purse not known to be short for it. */
export function kitDue(i: KitIn): boolean {
  return i.free && i.next && !(i.kitPoor !== null && i.copper < i.kitPoor);
}

export interface TrainIn {
  /** A loop with trainers and Train On Level set. */
  loopTrains: boolean;
  /** Train Cap (0 = none). */
  trainCap: number;
  level: number;
  xpNeeded: number | null;
  /** Levels banked (an engine without the count sends none: at least one is in when `xpNeeded` is 0). */
  banked: number | undefined;
  /** Levels to bank before a trip (`trainAfterLevels`). */
  after: number;
  trainTrip: boolean;
  trainRun: boolean;
  /** The level no trainer was found for (-1 = none). */
  noTrainer: number;
  /** The level and fee a trip found the purse short for. */
  poorFor: { level: number; cost: number } | null;
  copper: number;
}

/**
 * party-level-trip: a trip starts once `after` levels are banked (never past the cap); once under way (`trainRun`) it trains
 * down to the last level in. `reset` clears `trainRun` when a level is still to earn.
 */
export function trainingDue(i: TrainIn): Due {
  const reset = i.xpNeeded !== 0;
  const run = i.trainRun && !reset;
  const banked = Math.max(1, i.banked ?? 0);
  const ready = run || banked >= i.after;
  const due = i.loopTrains && (i.trainCap === 0 || i.level < i.trainCap) && i.xpNeeded === 0 && i.level > 0 && !i.trainTrip &&
    i.noTrainer !== i.level && ready && !(i.poorFor?.level === i.level && i.copper < i.poorFor.cost);
  return { due, reset };
}

/** Whether buying an item of `itemWeight` keeps the carried weight within the Pickup Limit (unknown weight: it fits). */
export function buyFits(weight: Weight | null | undefined, itemWeight: number, pickupLimit: number): boolean {
  if (!weight || weight.max <= 0) return true;
  return weight.carried + itemWeight <= carryCap(weight.max, pickupLimit);
}

export interface TripWayIn {
  /** Where the trip goes. */
  place: "bank" | "trainer";
  /** The steps of the way there as the character is, or null with no way. */
  steps: number | null;
  /** Bank Within (steps; 0 = any distance). A trainer trip passes 0. */
  within: number;
  /**
   * SYS-platform-beta/trip-key-buy: with no way, the key item a shop in reach sells that opens one (`keyBuyPlan`), and the
   * steps through that shop to the place; null for none (no seller, or the purse doesn't cover it).
   */
  buy: { item: string; steps: number } | null;
  /** This run already bought that item: a second buy is not tried. */
  bought: boolean;
  /** The item fits under the Pickup Limit (`buyFits`): a heavy bank trip would otherwise stop at the counter. */
  fits: boolean;
  /** The steps of the way there with the deadly rooms let in, when Go Around Deadly Rooms shuts them; null for none. Asked only for a skip. */
  open: () => number | null;
  /** The carried item the no-way answer names (`needs <item>`), for the note; null for none. */
  needs: string | null;
}

export type TripWay = { kind: "go" } | { kind: "buy"; item: string; note: string } | { kind: "skip"; note: string; /** The run line's lasting words (`TravelStatus.reasons`). */ why: string; /** Those words for a phone. */ short?: string };

/**
 * SYS-platform-beta/trip-key-buy: a bank or trainer trip with no way there buys the key item that opens one, as a way to a
 * destination does (`headToShop`); else it is skipped with a note that names the missing item where the answer names one.
 */
export function tripWay(i: TripWayIn): TripWay {
  const far = (steps: number) => i.within > 0 && steps > i.within;
  const none = { kind: "skip" as const, note: `no bank within ${i.within} steps, carrying on`, why: `no bank within ${i.within} steps` };
  const tooFar = (steps: number): TripWay => {
    const open = i.open();
    return open !== null && !far(open) && open < steps ? { kind: "skip", note: `the safe way to the ${i.place} is ${steps} steps, over your limit of ${i.within}, carrying on`, why: `safe way to the ${i.place}: ${steps} steps, limit ${i.within}` } : none;
  };
  if (i.steps !== null) return far(i.steps) ? tooFar(i.steps) : { kind: "go" };
  if (i.buy && !i.bought && !i.fits) return { kind: "skip", note: `you carry too much to buy a ${i.buy.item} for the ${i.place}, carrying on`, why: `too heavy to buy a ${i.buy.item} for the ${i.place}`, short: `too heavy to buy a ${i.buy.item}` };
  if (i.buy && !i.bought) return far(i.buy.steps) ? tooFar(i.buy.steps) : { kind: "buy", item: i.buy.item, note: `heading to buy a ${i.buy.item} for the ${i.place}` };
  const open = i.open();
  if (open !== null) return far(open) ? none : { kind: "skip", note: `every way to the ${i.place} goes through deadly rooms, carrying on`, why: `only deadly ways to the ${i.place}` };
  if (i.needs) return { kind: "skip", note: `the way to the ${i.place} needs a ${i.needs}, carrying on`, why: `can't reach the ${i.place}: needs a ${i.needs}` };
  return { kind: "skip", note: i.place === "bank" ? "no bank you can reach, carrying on" : "no trainer you can reach for your level, carrying on", why: `no ${i.place} in reach` };
}
