/**
 * Key planners (`SYS-platform-beta/nav-route`): a key to buy on the way, a lap's missing keys, and the keys a
 * route's doors take. Split from `route.ts` (client-runner-pure-modules).
 */

import { exitLands, movesOf, type RoomExit, type RoomGraph } from "../model/stream/room-graph.js";
import type { CommandNeed, ExitGate, Opener } from "./gates.js";
import { distancesFrom, isRoute, judgeDrift, judgeExit, keySales, lapExit, planRoute, remoteLocks, type Route, type RouteOptions, type RouteStep, sameName, type Traveller } from "./route.js";
import { type ChainMemo, chainRoute, MAX_REMOTE_LOCKS, openerChain, routeOrLevers } from "./routeLevers.js";

/**
 * A key item to buy on the way (SYS-platform-beta/key-item-auto-buy, owner s477: the Bard's Room stairs want a room ticket,
 * which the Tavern below sells): `toShop` reaches the nearest shop room that sells it (`RoomNode.sells`) at a price the purse
 * covers at its dearest, and `fromShop` goes on from there to the goal with the item. Null when the goal is out of reach
 * anyway, the purse or the inventory is unknown, or no shop in reach sells what the way needs. One item: a way that needs
 * two to buy is planned again after the first (the runner's buy leg re-plans).
 */
export interface KeyBuy {
  item: string;
  /** The most it costs at that shop, in copper (`rooms-layout.ts` mostShopPrice). */
  copper: number;
  toShop: Route;
  fromShop: Route;
}

/** The key items shops sell that the character doesn't carry, by lower-cased name, with where and for how much. */
export function keySellers(graph: RoomGraph, who: Traveller): Map<string, { room: string; item: string; copper: number }[]> {
  const sellers = new Map<string, { room: string; item: string; copper: number }[]>();
  for (const n of graph.rooms.values()) {
    for (const sale of n.sells ?? []) {
      const k = sale.item.toLowerCase();
      if (!who.items!.some((i) => sameName(i, k))) sellers.set(k, [...(sellers.get(k) ?? []), { room: n.key, ...sale }]);
    }
  }
  return sellers;
}

/**
 * The items a gate takes that a shop might sell, lower-cased (`keyBuyPlan`, travel-door-key-shop-buy): a key exit's item, a
 * door's key, and what its openers use up or test the character carries (a lever's item, a phrase's `carry` need).
 */
function gateItems(gate: ExitGate | undefined): string[] {
  if (!gate) return [];
  const ofNeeds = (needs: readonly CommandNeed[] | undefined) => (needs ?? []).flatMap((n) => (n.k === "carry" && n.has ? [n.item] : []));
  const ofOpeners = (os: readonly Opener[] | undefined) => (os ?? []).flatMap((o) => [...(o.item ? [o.item] : []), ...ofNeeds(o.needs)]);
  const out = gate.k === "key" ? [gate.item]
    : gate.k === "door" ? [...(gate.key ? [gate.key] : []), ...ofOpeners(gate.lever)]
    : gate.k === "locked" ? (gate.key ? [gate.key] : [])
    : gate.k === "hidden" ? ofOpeners(gate.open)
    : gate.k === "command" ? ofNeeds(gate.needs)
    : [];
  return out.map((k) => k.toLowerCase());
}

/**
 * The rooms a key-item buy could open at all, from one search with every sold key item in hand
 * (`SYS-platform-beta/nav-travel-overlay-responsive`): an entry with none of its rooms here has no `keyBuyPlan`, so the
 * overlay skips that entry's per-entry searches. Empty when the purse or inventory is unknown or no shop sells a key item.
 */
export function keyBuyReach(graph: RoomGraph, from: string, who: Traveller): ReadonlySet<string> {
  if (!who.items || who.copper === undefined) return new Set();
  const sellers = keySellers(graph, who);
  if (sellers.size === 0) return new Set();
  return new Set(distancesFrom(graph, from, { ...who, items: [...who.items, ...sellers.keys()] }).keys());
}

/**
 * SYS-platform-beta/nav-no-route-plan-cost: is there any way to `goals` with everything `planTrip`'s fallbacks could grant at once:
 * every item a shop sells (keys and drift gear) and every key on offer (`offered`) in hand, any purse, a drop, a jump, gear and a
 * light accepted, and every lock that levers in other rooms open taken as open (one plain search: no lever legs planned). No:
 * none of the fallbacks finds one either, so a no-route pick skips them.
 */
export function anyWayAtAll(graph: RoomGraph, from: string, goals: readonly string[], who: Traveller, opts: RouteOptions, offered: readonly string[]): boolean {
  const sold = keySellers(graph, who);
  const everything: Traveller = {
    ...who, drops: true, jumps: true, casts: true, buyGear: true, buyLight: true, light: true,
    items: [...(who.items ?? []), ...sold.keys(), ...offered], copper: Number.MAX_SAFE_INTEGER,
    opened: new Set([...(who.opened ?? []), ...remoteLocks(graph).map((l) => l.id)]),
  };
  return isRoute(planRoute(graph, from, [...goals], everything, opts));
}

export function keyBuyPlan(graph: RoomGraph, from: string, goals: string | Iterable<string>, who: Traveller, opts: RouteOptions = {}): KeyBuy | null {
  if (!who.items || who.copper === undefined) return null;
  const sellers = keySellers(graph, who);
  if (sellers.size === 0) return null;
  const way: BuyWay = (_tag, at, g, w) => { const r = routeOrLevers(graph, at, g, w, opts); return isRoute(r) ? r : null; };
  return buyPlanWith(graph, from, typeof goals === "string" ? [goals] : [...goals], who, sellers, way);
}

/** One leg of a buy plan (`keyBuyPlan`): a route, else one through levers in other rooms; `tag` names the traveller for a memo. */
type BuyWay = (tag: string, from: string, goals: string[], who: Traveller) => Route | null;

/**
 * `keyBuyPlan` for many goal sets from one room and character (the Travel overlay's rows, SYS-platform-beta/nav-search-first-key-residual):
 * the same answers, but each leg's traveller (every sold item in hand; as is; with the bought item) searches one shared tree
 * per start (`ChainMemo`, as `openerPlanner`), not one search per row. A search's first key ran ~1 s of per-row legs at 4x.
 */
export function keyBuyPlanner(graph: RoomGraph, from: string, who: Traveller, opts: RouteOptions = {}): (goals: readonly string[]) => KeyBuy | null {
  if (!who.items || who.copper === undefined) return () => null;
  const sellers = keySellers(graph, who);
  if (sellers.size === 0) return () => null;
  const memos = new Map<string, ChainMemo>();
  const way: BuyWay = (tag, at, g, w) => {
    let memo = memos.get(tag);
    if (!memo) memos.set(tag, (memo = { chains: new Map(), trees: new Map() }));
    if (!graph.rooms.has(at)) return null;
    const r = chainRoute(graph, at, g, w, opts, memo);
    if (r) return r;
    const c = openerChain(graph, at, g, w, opts, new Set(w.opened ?? []), MAX_REMOTE_LOCKS, memo);
    return c && { steps: [...c.steps], to: c.to, cost: c.cost };
  };
  return (goals) => buyPlanWith(graph, from, [...goals], who, sellers, way);
}

function buyPlanWith(graph: RoomGraph, from: string, goalList: string[], who: Traveller, sellers: ReturnType<typeof keySellers>, way: BuyWay): KeyBuy | null {
  const allWho = { ...who, items: [...who.items!, ...sellers.keys()] };
  // Each leg may work levers in other rooms on the way (SYS-platform-beta/travel-buy-plus-opener: Carved Doorway 9:1007).
  const withAll = way("all", from, goalList, allWho);
  if (!withAll) return null;
  const needs = withAll.steps.flatMap((st) => {
    const room = graph.rooms.get(st.from);
    // The step's exit: the one to its room, or one whose drop lands there (travel-buy-plus-oneway: the rope exit 12:221).
    const lands = (e: RoomExit) => exitLands(e) === st.to || (st.kind === "drop" && (judgeExit(e, allWho) as { lands?: string }).lands === st.to);
    const exits = room ? movesOf(room).filter(lands) : [];
    // An exit this character can't take as it is but can with one sold item: a key item, a door's key or a phrase's carried
    // item (travel-door-key-shop-buy: the skeleton key for 9:873, the crowbar for the Warehouse Door 1:1104).
    if (!exits.some((e) => "move" in judgeExit(e, who))) {
      for (const e of exits) {
        const item = gateItems(e.gate).find((k) => sellers.has(k) && "move" in judgeExit(e, { ...who, items: [...who.items!, k] }));
        if (item) return [item];
      }
    }
    // `buyGear`: a moving room that would move this character, left put by carrying one of a group a shop sells: the
    // group's cheapest (one shop's dearest price, `mostShopPrice`).
    if (!who.buyGear) return [];
    const drift = exits.find((e) => e.drift && judgeDrift(e.drift, { ...who, drops: false }) !== "pass")?.drift;
    const cheapest = (k: string) => Math.min(...sellers.get(k)!.map((sl) => sl.copper));
    const group = (drift?.stay?.carry ?? []).flat().filter((k) => sellers.has(k)).sort((a, b) => cheapest(a) - cheapest(b));
    return group.length ? [group[0]] : [];
  });
  const want = needs[0];
  if (!want) return null;
  const affordable = sellers.get(want)!.filter((sl) => sl.copper <= who.copper!);
  const toShop = affordable.length ? way("who", from, affordable.map((sl) => sl.room), who) : null;
  if (!toShop) return null;
  const at = affordable.find((sl) => sl.room === toShop.to)!;
  const fromShop = way(`buy:${at.item}:${at.copper}`, toShop.to, goalList, { ...who, items: [...who.items!, at.item], copper: who.copper! - at.copper });
  return fromShop ? { item: at.item, copper: at.copper, toShop, fromShop } : null;
}

/** The way to `goals` buying this one sold item first: the nearest seller the purse covers, then on with it in hand. */
export function keyBuyOne(graph: RoomGraph, from: string, goals: string[], who: Traveller, item: string, purse: number, opts: RouteOptions): KeyBuy | null {
  if (!isRoute(planRoute(graph, from, goals, { ...who, items: [...who.items!, item] }, opts))) return null;
  const affordable = (keySellers(graph, who).get(item) ?? []).filter((sl) => sl.copper <= purse);
  const toShop = affordable.length ? planRoute(graph, from, affordable.map((sl) => sl.room), who, opts) : null;
  if (!toShop || !isRoute(toShop)) return null;
  const at = affordable.find((sl) => sl.room === toShop.to)!;
  const fromShop = planRoute(graph, toShop.to, goals, { ...who, items: [...who.items!, at.item], copper: purse - at.copper }, opts);
  return isRoute(fromShop) ? { item: at.item, copper: at.copper, toShop, fromShop } : null;
}

/**
 * SYS-platform-beta/key-item-auto-buy-loops (owner s479 pick: buy before a lap, like the toll top-up): the first lap step
 * whose exit wants a key item this character doesn't hold, has no way round and a shop in reach sells at a price the purse
 * covers, with the item and the most the nearest seller asks (`keyBuyPlan` from the step). Null when no step is such. A one-use item (the room ticket) is spent on the lap before, so each lap that
 * needs one buys one. A step into a moving room that would move this character, left put by gear a shop sells (White Forest's
 * lake rooms: a log raft or a wooden skiff), buys that gear the same way (`buyGear`; nav-sweep-gear-only-laps): it lasts, so
 * it is bought once.
 */
export function lapKeyBuy(graph: RoomGraph, steps: readonly RouteStep[], who: Traveller, opts: RouteOptions = {}): { item: string; copper: number; step: RouteStep } | null {
  for (const s of steps) {
    const exit = lapExit(graph, s);
    const gate = exit?.gate;
    const keyed = gate?.k === "key" && !!who.items && !who.items.some((i) => sameName(i, gate.item));
    const adrift = !keyed && !!who.items && !!exit?.drift?.stay?.carry && judgeDrift(exit.drift, { ...who, drops: false }) !== "pass";
    if (!keyed && !adrift) continue;
    if (isRoute(planRoute(graph, s.from, [s.to], who, opts))) continue;
    const buy = keyBuyPlan(graph, s.from, [s.to], adrift ? { ...who, buyGear: true } : who);
    // A step no shop opens (a dropped key) is the lap fetch's (`lapKeyFetches`): a later step's buy still counts (Inner Sanctum:
    // the jagged bone key, then the lake's raft).
    if (buy) return { item: buy.item, copper: buy.copper, step: s };
  }
  return null;
}

/** A key item the lap's steps want that this character doesn't hold (spent on the lap before), or null. */
export function lapKeyMissing(graph: RoomGraph, steps: readonly RouteStep[], who: Traveller): string | null {
  for (const s of steps) {
    const gate = lapExit(graph, s)?.gate;
    if (gate?.k === "key" && who.items && !who.items.some((i) => sameName(i, gate.item))) return gate.item;
  }
  return null;
}

/**
 * SYS-platform-beta/party-key-items: the key items (room tickets too) the steps' exits take that this character goes
 * through: one it holds, or one a shop sells (it buys that on the way). One it neither holds nor can buy, it walks round.
 * In the order the steps meet them: a lasting key once, an item whose uses run out (the one-use room ticket) as many times
 * as the passes spend (SYS-platform-beta/party-key-items-counts), each repeat next to the first.
 */
export function stepKeyItems(graph: RoomGraph, steps: readonly RouteStep[], who: Traveller): string[] {
  const out = new Map<string, { item: string; passes: number }>();
  const sales = keySales(graph);
  for (const s of steps) {
    const gate = lapExit(graph, s)?.gate;
    if (gate?.k !== "key") continue;
    const k = gate.item.toLowerCase();
    const was = out.get(k);
    if (was) was.passes += 1;
    else if (who.items?.some((i) => sameName(i, gate.item)) || sales.has(k)) out.set(k, { item: gate.item, passes: 1 });
  }
  return [...out].flatMap(([k, { item, passes }]) => {
    const uses = sales.get(k)?.uses;
    return Array<string>(uses ? Math.ceil(passes / uses) : 1).fill(item);
  });
}

/**
 * The keys the doors along `steps` take (`SYS-platform-beta/travel-route-keys`, gates.ts `key`), lower-cased, whether
 * carried or not: the runner picks one up from the floor on the way so the door gets its key before a pick or a bash.
 */
export function routeDoorKeys(graph: RoomGraph, steps: readonly RouteStep[]): Set<string> {
  const out = new Set<string>();
  for (const s of steps) {
    const gate = lapExit(graph, s)?.gate;
    if ((gate?.k === "door" || gate?.k === "locked") && gate.key) out.add(gate.key.toLowerCase());
  }
  return out;
}

/** The traveller without the key items the lap's own exits take (judged as the second lap meets them). */
export function withoutLapKeys(graph: RoomGraph, steps: readonly RouteStep[], who: Traveller): Traveller {
  if (!who.items) return who;
  const keys = steps.flatMap((s) => {
    const gate = lapExit(graph, s)?.gate;
    return gate?.k === "key" ? [gate.item] : [];
  });
  return keys.length ? { ...who, items: who.items.filter((i) => !keys.some((k) => sameName(i, k))) } : who;
}
