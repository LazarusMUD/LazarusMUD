/**
 * The way to a destination or a loop's start, as Travel plans it (`useTravel` planFor), without React: the plain route, then
 * levers elsewhere, a key item bought on the way, a one-way drop or the gear that stops it, a key fetched (floor, lair or
 * guard), a jump that can miss, and a light bought for a dark search. One function so the Travel window and the no-route
 * census (`scripts/travel-census.ts`, travel-no-route-census) plan alike.
 */

import type { RoomGraph } from "../model/stream/room-graph.js";
import type { LoopDrops } from "../model/serverOptions.js";
import { keyFetchPlan, keyNeedText, unsoldKeyNeeded, type KeyOffer, type KeyStop } from "./keyDetour.js";
import { blockingWhy, DARK_SEARCH_WHY, isRoute, keySales, planRoute, routeShare, type Route, type RouteOptions, type RouteStep, type Traveller } from "./route.js";
import { castOf, jumpOf, oneWayOf, withOneWay, type CastExit, type Jump, type OneWay } from "./routeJumps.js";
import { openerPlan } from "./routeLevers.js";
import { anyWayAtAll, keyBuyPlan } from "./routeKeys.js";
import { darkNeed, gearBuyPlan, gearPairPlan, lightBuyPlan } from "./routeGear.js";

/**
 * The way there is only one way (`SYS-platform-beta/nav-drift-fall-as-move`, owner s583/s584): `route` takes a drop the
 * player must confirm (`OneWay`: the room, the fall's hurt, what the way back needs). `gear`: the way through the shop that
 * sells it instead (`keyBuyPlan` with `buyGear`), the cheapest in reach; `short` when the purse can't pay it yet.
 */
export interface OneWayPlan extends OneWay {
  /** `then`: a second item bought after `item` (nav-two-gear-buy-first); `copper` is then both prices. */
  gear?: { item: string; then?: string; copper: number; route: Route; short?: boolean };
}

/**
 * A light the way wants (`SYS-platform-beta/nav-light-buy-on-way`, owner s596: offered as the rope is): a search in a room
 * too dark for this character, with a light bought on the way first (`lightBuyPlan`). `route` runs through `shop`; `only`
 * when there is no other way (the plan's own route is then this one); `short` when the purse can't pay it yet.
 */
export interface DarkPlan {
  item: string;
  copper: number;
  shop: string;
  route: Route;
  only?: true;
  short?: true;
}

/**
 * An item bought on the way (`keyBuyPlan`): a key item the way needs (key-item-auto-buy), or `gear`: the gear that stops
 * a moving room on the only way there (`SYS-platform-beta/nav-sweep-map17-start-no-way-out`; the run plans `buyGear`).
 */
export interface PlanBuy {
  item: string;
  copper: number;
  gear?: true;
  /** A second gear item bought after `item` (nav-two-gear-buy-first: the Buy Both First choice); `copper` is then both prices. */
  then?: string;
}

/**
 * A door's key fetched on the way (SYS-platform-beta/travel-key-detour): from a floor seen (A), or a `monster`'s lair or guard
 * (B, G), or a `phrase` typed in a room whose script gives it (S). `noWayOut`: the fight's room has no way out but the locked door (`KeyStop.noWayOut`, travel-guard-fight-no-retreat).
 */
/** One stop of a fetch on the way (`KeyStop`); `copper`: gear bought there for a fetch leg's own way (nav-key-fetch-leg-needs). */
export interface PlanFetch { item: string; room: string; monster?: string; by?: string; phrase?: string; noWayOut?: true; copper?: number; above?: true }

/** The planned way and what the confirmation asks about; `route` is always a route. */
export interface TripPlan {
  route: Route;
  buy?: PlanBuy;
  fetch?: PlanFetch[];
  oneWay?: OneWayPlan;
  jump?: Jump;
  /** The only way types a phrase that casts a lasting state on you (the Altar of Blood's `touch altar`): asked once (owner s768). */
  cast?: CastExit;
  dark?: DarkPlan;
}

export interface TripInput {
  graph: RoomGraph;
  here: string;
  goals: readonly string[];
  who: Traveller;
  opts?: RouteOptions;
  /** Where a key can be had (`useTravel` keyOffers: floors seen, lairs by LOOPDROPS, keyed doors' guards); read only when no other way works. */
  offers: () => readonly KeyOffer[];
  dropsMode: LoopDrops;
  /** A loop's lap, for its own dark searches; empty for a destination. */
  lap?: readonly RouteStep[];
}

/** Plans the trip; why not, as the Travel window words it, when it can't. */
export function planTrip({ graph, here, goals, who, opts = {}, offers, dropsMode, lap = [] }: TripInput): TripPlan | string {
  // planner-route-reuse-perf: the fallbacks below ask the same searches again and again; one share answers the repeats.
  opts = opts.share ? opts : { ...opts, share: routeShare() };
  let route = planRoute(graph, here, goals, who, opts);
  // nav-no-route-plan-cost: no way even with everything the fallbacks grant: straight to the reason.
  if (!isRoute(route) && !anyWayAtAll(graph, here, goals, who, opts, offers().map((o) => o.item))) return noRoute(graph, here, goals, who, opts, offers, dropsMode, route.why);
  let buy: PlanBuy | undefined;
  let oneWay: OneWayPlan | undefined;
  // A concealed exit that levers or buttons in other rooms open (nav-remote-openers-elsewhere): work them on the way.
  const viaLevers = isRoute(route) ? null : openerPlan(graph, here, goals, who, opts);
  if (viaLevers) route = viaLevers;
  if (!isRoute(route)) {
    // The runner's approach buys a key item the way needs (key-item-auto-buy); a loop's approach too.
    const plan = keyBuyPlan(graph, here, goals, who, opts);
    if (plan) {
      route = { steps: [...plan.toShop.steps, ...plan.fromShop.steps], to: plan.fromShop.to, cost: plan.toShop.cost + plan.fromShop.cost };
      buy = { item: plan.item, copper: plan.copper };
    } else {
      // Only one way (nav-drift-fall-as-move): a drop the player confirms, or the gear that stops it bought first
      // (nav-drift-buy-gear), priced even when the purse is short so the confirmation can say what it costs.
      const drop = planRoute(graph, here, goals, withOneWay(who, "drop"), opts);
      const ow = isRoute(drop) ? oneWayOf(graph, drop, who) : null;
      if (ow && isRoute(drop)) {
        route = drop;
        const gear = noDropGear(graph, here, goals, who, opts);
        oneWay = { ...ow, ...(gear ? { gear } : {}) };
      } else if (who.copper !== undefined) {
        // The only way runs through a moving room that gear a shop sells keeps put (nav-sweep-map17-start-no-way-out:
        // Arlysia's rope and grapple, the docks' raft): bought on the way, as a key item is; priced when the purse is short.
        const gear = gearBuyPlan(graph, here, goals, who, opts);
        if (gear?.short) return `No route: ${route.why}. A ${gear.item} costs ${Math.ceil(gear.copper / 100)} gold, more than you carry.`;
        if (gear) {
          route = { steps: [...gear.toShop.steps, ...gear.fromShop.steps], to: gear.fromShop.to, cost: gear.toShop.cost + gear.fromShop.cost };
          buy = { item: gear.item, copper: gear.copper, gear: true };
        }
      }
      // A key item bought and a drop taken (SYS-platform-beta/travel-buy-plus-oneway: the Ancient Fortress, behind the
      // Scorching Desert's rope and grapple exit 12:221 and a drop, L50+): the one-way confirmation covers it, and the run
      // on the "drop" choice buys the item on the way as any run does (`travel.ts` headToShop plans with the choice).
      // nav-lap-gear-before-one-way: or the gear a moving room past the drop wants (Crystal Lake from Newhaven: the harness
      // drop, then the lake's raft), bought on the way as the run on the "drop" choice does (`travel.ts` headToShop).
      if (!isRoute(route)) {
        const dropWho = withOneWay(who, "drop");
        const keyOnly = keyBuyPlan(graph, here, goals, dropWho, opts);
        const gearOnly = keyOnly || who.copper === undefined ? null : gearBuyPlan(graph, here, goals, dropWho, opts);
        const both = keyOnly ?? (gearOnly && !gearOnly.short ? gearOnly : null);
        const via = both && { steps: [...both.toShop.steps, ...both.fromShop.steps], to: both.fromShop.to, cost: both.toShop.cost + both.fromShop.cost };
        const ow = via ? oneWayOf(graph, via, who) : null;
        if (both && via && ow) {
          route = via;
          buy = { item: both.item, copper: both.copper, ...(keyOnly ? {} : { gear: true as const }) };
          // nav-two-gear-buy-first: the way without the drop, when gear keeps it (Crystal Lake: rope and grapple, then a raft).
          const gear = noDropGear(graph, here, goals, who, opts);
          oneWay = { ...ow, ...(gear ? { gear } : {}) };
        }
      }
    }
  }
  // travel-key-detour: a key seen on a floor (A), a room script's phrase (S), else a monster's lair (B) or a keyed door's guard
  // (G), fetched on the way.
  let fetch: PlanFetch[] | undefined;
  if (!isRoute(route)) {
    const f = keyFetchPlan(graph, here, goals, who, offers(), opts);
    if (f) {
      route = { steps: [...f.toKey.steps, ...f.fromKey.steps], to: f.fromKey.to, cost: f.toKey.cost + f.fromKey.cost };
      fetch = planFetches(graph, f);
    }
  }
  // Only a jump that can miss (nav-sweep-unknown-ability-check, owner s637 "ask each time"): the confirmation names the
  // odds at this character's Agility and where a miss lands; Go Anyway runs with the "jump" choice.
  let jump: Jump | undefined;
  if (!isRoute(route)) {
    const jumpy = planRoute(graph, here, goals, withOneWay(who, "jump"), opts);
    const j = isRoute(jumpy) ? jumpOf(graph, jumpy, who) : null;
    if (j && isRoute(jumpy)) {
      jump = j;
      route = jumpy;
    }
  }
  // Only a phrase that casts a lasting state on you (nav-gated-loop-altar-exit-cast, owner s768 "ask once", as the jump): the
  // Altar of Blood's only way out, on the Black Fortress amulet's fetch. The confirmation names the spell; Go Anyway runs with "cast".
  let cast: CastExit | undefined;
  if (!isRoute(route)) {
    const cw = withOneWay(who, "cast");
    const plain = planRoute(graph, here, goals, cw, opts);
    const f = isRoute(plain) ? null : keyFetchPlan(graph, here, goals, cw, offers(), opts);
    const via = isRoute(plain) ? plain : f ? { steps: [...f.toKey.steps, ...f.fromKey.steps], to: f.fromKey.to, cost: f.toKey.cost + f.fromKey.cost } : null;
    const c = via ? castOf(graph, via) : null;
    if (c && via) {
      cast = c;
      route = via;
      if (f) fetch = planFetches(graph, f);
    }
  }
  // A search in a room too dark for this character on the shorter way, the only way, or the lap (nav-light-buy-on-way):
  // offered as the rope is, priced even when the purse is short so the confirmation can say what it costs.
  let dark: DarkPlan | undefined;
  if (!buy && !oneWay && !jump && !cast && who.copper !== undefined) {
    const lb = lightBuyPlan(graph, here, goals, { ...who, copper: Number.MAX_SAFE_INTEGER }, opts, lap);
    const via = lb && { steps: [...lb.toShop.steps, ...lb.fromShop.steps], to: lb.fromShop.to, cost: lb.toShop.cost + lb.fromShop.cost };
    if (lb && via && (!isRoute(route) || via.cost < route.cost || darkNeed(graph, lap, who) > 0)) {
      const short = lb.copper > who.copper;
      if (!isRoute(route) && short) return `No route: ${DARK_SEARCH_WHY}. A ${lb.item} costs ${Math.ceil(lb.copper / 100)} gold, more than you carry.`;
      dark = { item: lb.item, copper: lb.copper, shop: graph.rooms.get(lb.toShop.to)?.name ?? lb.toShop.to, route: via, ...(isRoute(route) ? {} : { only: true as const }), ...(short ? { short: true as const } : {}) };
      if (!isRoute(route)) route = via;
    }
  }
  if (!isRoute(route)) return noRoute(graph, here, goals, who, opts, offers, dropsMode, route.why);
  return { route, ...(buy ? { buy } : {}), ...(fetch ? { fetch } : {}), ...(oneWay ? { oneWay } : {}), ...(jump ? { jump } : {}), ...(cast ? { cast } : {}), ...(dark ? { dark } : {}) };
}

/** A fetch's stops as the plan card words them: room names, in turn. */
export function planFetches(graph: RoomGraph, f: KeyStop & { more?: readonly KeyStop[] }): PlanFetch[] {
  return [f, ...(f.more ?? [])].map((k) => ({ item: k.item, room: graph.rooms.get(k.room)?.name ?? k.room, ...(k.monster ? { monster: k.monster } : {}), ...(k.by ? { by: k.by } : {}), ...(k.phrase ? { phrase: k.phrase } : {}), ...(k.noWayOut ? { noWayOut: true as const } : {}), ...(k.copper !== undefined ? { copper: k.copper } : {}), ...(k.above ? { above: true as const } : {}) }));
}

/**
 * The Buy First choice of a drop's confirmation (nav-drift-buy-gear): the gear that keeps the way without the drop, one item
 * (`keyBuyPlan` with `buyGear`) or two (`gearPairPlan`, nav-two-gear-buy-first), priced at any purse (`short` when it can't pay).
 */
function noDropGear(graph: RoomGraph, here: string, goals: readonly string[], who: Traveller, opts: RouteOptions): OneWayPlan["gear"] | undefined {
  if (who.copper === undefined) return undefined;
  const one = keyBuyPlan(graph, here, goals, { ...withOneWay(who, "gear"), copper: Number.MAX_SAFE_INTEGER }, opts);
  const two = one ? null : gearPairPlan(graph, here, goals, who, opts);
  const first = one ?? two?.first;
  if (!first) return undefined;
  const copper = first.copper + (two?.second.copper ?? 0);
  const route = { steps: [...first.toShop.steps, ...first.fromShop.steps], to: first.fromShop.to, cost: first.toShop.cost + first.fromShop.cost };
  return { item: first.item, ...(two ? { then: two.second.item } : {}), copper, route, ...(copper > who.copper ? { short: true } : {}) };
}

/**
 * The items the refusal may take as got (`blockingWhy`): every offer's item, less those whose every offer waits on a quest stage
 * the client can't see (nav-levitation-potion-route, s811: the gnome alchemist's `ask gnome potion` checks ability 133 >= 3, so
 * Crumbling Ruin's reason still names the potion of levitation rather than only the Strength roll past it).
 */
function reasonOffered(offers: readonly KeyOffer[], who: Traveller): string[] {
  const quest = (o: KeyOffer) => !who.passesTests && !!o.gate?.needs.some((n) => n.k === "quest");
  return [...new Set(offers.filter((o) => !quest(o)).map((o) => o.item))];
}

/** The refusal: only what still blocks once a buy, a fetch, an opener, a drop or a jump is granted (travel-why-blocked-passable-gates). */
function noRoute(graph: RoomGraph, here: string, goals: readonly string[], who: Traveller, opts: RouteOptions, offers: TripInput["offers"], dropsMode: TripInput["dropsMode"], fallback: string): string {
  const why = blockingWhy(graph, here, goals, who, opts, reasonOffered(offers(), who)) ?? fallback;
  const key = unsoldKeyNeeded(graph, why, keySales(graph));
  return key ? keyNeedText(key, dropsMode) : `No route: ${why}.`;
}
