/**
 * Gear and light planners (`SYS-platform-beta/nav-route`): an item to buy that lets a route past a spell room,
 * and a light for dark rooms on the way. Split from `route.ts` (client-runner-pure-modules).
 */

import { exitLands, type RoomGraph } from "../model/stream/room-graph.js";
import { DARK_BELOW } from "./gates.js";
import { type RoomDrift } from "./roomDrift.js";
import { isRoute, judgeDrift, lapExit, planRoute, type Route, type RouteOptions, type RouteStep, sameName, search, type Traveller } from "./route.js";
import { withOneWay } from "./routeJumps.js";
import { routeOrLevers } from "./routeLevers.js";
import { type KeyBuy, keyBuyOne, keyBuyPlan, keySellers } from "./routeKeys.js";

/**
 * The way to `goals` when it runs through a moving room that gear a shop sells keeps put, and no other way exists
 * (`SYS-platform-beta/nav-sweep-map17-start-no-way-out`: Arlysia's way out climbs 10:295, which a rope and grapple from
 * Hap's General Store holds; the docks' rafts): `keyBuyPlan` with `buyGear`, the cheapest in reach the purse covers, else
 * priced at any purse with `short` so the refusal can name it. Null when the purse is unknown or no shop's gear opens a way.
 */
export function gearBuyPlan(graph: RoomGraph, from: string, goals: string | Iterable<string>, who: Traveller, opts: RouteOptions = {}): (KeyBuy & { short?: true }) | null {
  if (who.copper === undefined) return null;
  const goalList = typeof goals === "string" ? [goals] : [...goals];
  const gearWho = withOneWay(who, "gear");
  // No way even with every sold item in hand and any purse: no one buy opens one (keyBuyPlan's own first check, once here
  // instead of twice per purse and once per drift gear). Every no-walk destination ends here (nav-gear-buy-plan-cost).
  const sold = keySellers(graph, who);
  if (sold.size === 0) return null;
  const everything = { ...gearWho, items: [...(who.items ?? []), ...sold.keys()], copper: Number.MAX_SAFE_INTEGER };
  if (!isRoute(routeOrLevers(graph, from, goalList, everything, opts))) return null;
  // One item at a time: the cheapest way with every gear in hand can cross two moving rooms (Arlysia at L50+: the sea and
  // the climb), and the run buys one item.
  const plan = (purse: number) => {
    const one = keyBuyPlan(graph, from, goalList, { ...gearWho, copper: purse }, opts);
    if (one) return one;
    let best: KeyBuy | null = null;
    for (const item of driftGear(graph)) {
      if (!sold.has(item)) continue;
      const solo = keyBuyOne(graph, from, goalList, gearWho, item, purse, opts);
      if (solo && (!best || solo.toShop.cost + solo.fromShop.cost < best.toShop.cost + best.fromShop.cost)) best = solo;
    }
    return best;
  };
  const paid = plan(who.copper);
  if (paid) return paid;
  const priced = plan(Number.MAX_SAFE_INTEGER);
  return priced && priced.copper > who.copper ? { ...priced, short: true } : null;
}

/**
 * SYS-platform-beta/nav-two-gear-buy-first: the way to `goals` when it crosses two moving rooms that two different gear items
 * keep put and no one item opens it (Crystal Lake from Newhaven without the harness drop: the rope and grapple's climb, then
 * the lake's raft). `first` is bought at the nearest seller from `from`; `second` (`keyBuyOne`, from that shop with `first` in
 * hand) reaches the goals. The cheapest pair in steps; priced at any purse with `short` when the purse can't pay both. Null
 * when the purse or inventory is unknown, one item is enough (`gearBuyPlan`), or no pair opens a way.
 */
export function gearPairPlan(graph: RoomGraph, from: string, goals: string | Iterable<string>, who: Traveller, opts: RouteOptions = {}): { first: KeyBuy; second: KeyBuy; short?: true } | null {
  if (!who.items || who.copper === undefined) return null;
  const goalList = typeof goals === "string" ? [goals] : [...goals];
  const gearWho = withOneWay(who, "gear");
  const sold = keySellers(graph, who);
  const gear = [...driftGear(graph)].filter((i) => sold.has(i));
  if (gear.length < 2) return null;
  const everything = { ...gearWho, items: [...who.items, ...gear], copper: Number.MAX_SAFE_INTEGER };
  if (!isRoute(routeOrLevers(graph, from, goalList, everything, opts))) return null;
  const pair = (purse: number) => {
    let best: { first: KeyBuy; second: KeyBuy } | null = null;
    for (const a of gear) {
      const affordable = sold.get(a)!.filter((sl) => sl.copper <= purse);
      const toShop = affordable.length ? planRoute(graph, from, affordable.map((sl) => sl.room), gearWho, opts) : null;
      if (!toShop || !isRoute(toShop)) continue;
      const at = affordable.find((sl) => sl.room === toShop.to)!;
      const holding: Traveller = { ...gearWho, items: [...who.items!, at.item], copper: purse - at.copper };
      for (const b of gear) {
        if (b === a) continue;
        const second = keyBuyOne(graph, toShop.to, goalList, holding, b, purse - at.copper, opts);
        if (!second) continue;
        const cost = toShop.cost + second.toShop.cost + second.fromShop.cost;
        const bestCost = best ? best.first.toShop.cost + best.second.toShop.cost + best.second.fromShop.cost : Infinity;
        if (cost < bestCost) {
          const fromShop = { steps: [...second.toShop.steps, ...second.fromShop.steps], to: second.fromShop.to, cost: second.toShop.cost + second.fromShop.cost };
          best = { first: { item: at.item, copper: at.copper, toShop, fromShop }, second };
        }
      }
    }
    return best;
  };
  if (gearBuyPlan(graph, from, goalList, who, opts)) return null;
  const paid = pair(who.copper);
  if (paid) return paid;
  const priced = pair(Number.MAX_SAFE_INTEGER);
  return priced ? { ...priced, short: true } : null;
}

/**
 * SYS-platform-beta/nav-lap-gear-before-one-way: gear a lap's moving room wants that no shop in reach of the lap sells, bought
 * before the way (Inner Sanctum Whole Area: the lake step 17:1280 ne wants a log raft or wooden skiff, and the area is behind
 * the harness drop, so `lapKeyBuy` finds no shop from the step). The first such step's gear, as the nearest seller from `from`
 * the purse covers: `toShop` reaches it. Gear lasts, so one buy serves every lap. Null when the lap needs none, a step goes
 * round or buys from the lap, the purse or inventory is unknown, or no seller is in reach.
 */
export function lapGearAhead(graph: RoomGraph, from: string, steps: readonly RouteStep[], who: Traveller, opts: RouteOptions = {}): { item: string; copper: number; toShop: Route } | null {
  if (!who.items || who.copper === undefined) return null;
  for (const s of steps) {
    const drift = lapExit(graph, s)?.drift;
    const group = (drift?.stay?.carry ?? []).flat();
    if (!drift || group.length === 0 || judgeDrift(drift, { ...who, drops: false }) === "pass") continue;
    if (isRoute(planRoute(graph, s.from, [s.to], who, opts))) continue;
    if (keyBuyPlan(graph, s.from, [s.to], { ...who, buyGear: true }, opts)) continue;
    const sellers = [...graph.rooms.values()].flatMap((n) => (n.sells ?? [])
      .filter((sl) => sl.copper <= who.copper! && group.some((k) => sameName(sl.item, k)))
      .map((sl) => ({ room: n.key, item: sl.item, copper: sl.copper })));
    if (sellers.length === 0) return null;
    const toShop = planRoute(graph, from, [...new Set(sellers.map((sl) => sl.room))], who, opts);
    if (!isRoute(toShop)) return null;
    // The cheapest of the group at the shop the way reaches first.
    const at = sellers.filter((sl) => sl.room === toShop.to).sort((a, b) => a.copper - b.copper)[0]!;
    return { item: at.item, copper: at.copper, toShop };
  }
  return null;
}

/** Every item a moving room's spell keeps a carrier put with (`RoomDrift.stay.carry`), lower case; cached per graph. */
const driftGearOf = new WeakMap<RoomGraph, ReadonlySet<string>>();
function driftGear(graph: RoomGraph): ReadonlySet<string> {
  let gear = driftGearOf.get(graph);
  if (!gear) {
    gear = new Set([...graph.rooms.values()].flatMap((n) => n.exits.flatMap((e) => (e.drift?.stay?.carry ?? []).flat().map((k) => k.toLowerCase()))));
    driftGearOf.set(graph, gear);
  }
  return gear;
}

/**
 * How much light a dark search on these steps still wants (`SYS-platform-beta/nav-light-buy-on-way`): the most any step's
 * room falls short of `DARK_BELOW` with this traveller's sight, over the search steps it can't take as it is. 0: none.
 */
export function darkNeed(graph: RoomGraph, steps: readonly RouteStep[], who: Traveller): number {
  let need = 0;
  for (const s of steps) {
    const room = graph.rooms.get(s.from);
    const gate = room?.exits.find((e) => exitLands(e) === s.to && e.gate?.k === "hidden" && e.gate.search)?.gate;
    if (gate?.k !== "hidden" || gate.dark === undefined || who.light !== false) continue;
    const short = DARK_BELOW - (gate.dark + (who.sight ?? 0));
    if (short > 0 && !(who.lamp && who.lamp.light >= short)) need = Math.max(need, short);
  }
  return need;
}

/**
 * The way to `goals` through a shop that sells a light, when the way with one is a search in a room too dark for this
 * traveller (`SYS-platform-beta/nav-light-buy-on-way`, owner s596: offered as the rope is): the cheapest light bright
 * enough, at the nearest shop selling it at a price the purse covers. `lapSteps`: a loop's lap, whose dark searches count
 * too. Null when no such search is on the way, the purse is unknown, or no shop in reach sells a light bright enough.
 */
export function lightBuyPlan(graph: RoomGraph, from: string, goals: readonly string[], who: Traveller, opts: RouteOptions = {}, lapSteps: readonly RouteStep[] = []): KeyBuy | null {
  if (who.copper === undefined || who.light !== false) return null;
  const bright = { ...who, lamp: { item: "light", light: Number.MAX_SAFE_INTEGER } };
  const lit = planRoute(graph, from, [...goals], bright, opts);
  if (!isRoute(lit)) return null;
  const need = darkNeed(graph, [...lit.steps, ...lapSteps], who);
  if (need <= 0) return null;
  const sales = [...graph.rooms.values()].flatMap((n) => (n.lights ?? []).filter((l) => l.light >= need && l.copper <= who.copper!).map((l) => ({ room: n.key, ...l })));
  if (!sales.length) return null;
  const cheapest = Math.min(...sales.map((l) => l.copper));
  const best = sales.filter((l) => l.copper === cheapest);
  const toShop = planRoute(graph, from, best.map((l) => l.room), who, opts);
  if (!isRoute(toShop)) return null;
  const at = best.find((l) => l.room === toShop.to)!;
  const fromShop = planRoute(graph, toShop.to, [...goals], { ...who, lamp: { item: at.item, light: at.light }, copper: who.copper - at.copper }, opts);
  return isRoute(fromShop) ? { item: at.item, copper: at.copper, toShop, fromShop } : null;
}
