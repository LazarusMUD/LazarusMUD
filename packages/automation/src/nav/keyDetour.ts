/**
 * SYS-platform-beta/travel-key-detour (owner s642 + s643): when a keyed door is the only way on and no key is carried, bought
 * or lying on the route, Travel fetches one.
 *
 * - A: a key this character saw on a room's floor this sitting (`SeenKeys`): the trip walks there, picks it up (under the
 *   carry limit) and goes on. A wins whenever it has a key.
 * - B, when A has none: the lair (a spawn room) of a monster that drops the key, where the trip fights until the key drops.
 *   The monsters follow the sysop's LOOPDROPS option (`serverOptions.loopDrops`): `seen` only a monster this character has
 *   seen drop it (`nav/keyDropsStore.ts`, kept across sittings), `data` the game's drop tables (the engine's `drops`
 *   answer), `off` no B.
 * - G, in every LOOPDROPS mode (travel-guarded-door-keys, owner s651): the guard of a keyed door's own room (its `permNpc`,
 *   `RoomNode.guard`) is fought there for the key, as a lair is. It reads no drop table: the guard is in the room the door
 *   is in, which the player sees on walking in. 8 of vanilla's 9 guarded keyed doors pay out (the Large Tomb's class
 *   spirits, the Sealed Tomb's mummy); the trip that finds no key after the fight stops with the door's key named.
 * - S, in every LOOPDROPS mode (travel-room-script-item-source, owner s652): a room whose script puts the item in the pack
 *   when a phrase is typed there (`RoomNode.scriptItems`): the trip walks there, types it and lists the pack. No fight, so
 *   it comes before B and G; a floor seen (A) still wins.
 * - Neither: the trip stops and says which key the door needs (`keyStopLine`).
 * - A way through two keyed doors chains the fetches (the Large Tomb from town: the mummy's bone key, then the class door's).
 * - Two items can share a name (the stone keys 344 and 1944): a guard's offer carries its key's id and serves only a door
 *   taking that id (travel-key-same-name-items). What the character carries or sees is known by name only, so a carried
 *   or seen key of the name counts for either door.
 *
 * The game never says which monster dropped an item (only coins, engine combat/combatEvents.ts `monsterKillLines`), so
 * "seen drop" means a key that showed on the floor of the room where this character just made a kill, and wasn't there
 * before it.
 */

import type { RoomGraph } from "../model/stream/room-graph.js";
import { exitLands, movesOf } from "../model/stream/room-graph.js";
import type { LoopDrops } from "../model/serverOptions.js";
import type { SpawnTable } from "./catalog.js";
import { listedRooms } from "./listedRooms.js";
import { groundEntry } from "./loot.js";
import type { ExitGate } from "./gates.js";
import { commandPasses, isRoute, judgeDrift, lapExit, lapStepRefused, planRoute, type Route, type RouteOptions, type RouteStep, type Traveller } from "./route.js";
import { gearBuyPlan } from "./routeGear.js";
import { keySellers } from "./routeKeys.js";
import { bandDroppers, dropperLevels, markAbove, offerLevel } from "./dropperBand.js";
import { openerPlan } from "./routeLevers.js";
import type { DropRow } from "./yield.js";

/** Somewhere a key can be had: a floor it was seen on (no `monster`), or the lairs of a monster that drops it. */
export interface KeyOffer {
  /** The key's name, lower-cased. */
  item: string;
  /**
   * The key's item id, where the source knows it (a guard's door key): two items can share a name (the stone keys 344 and
   * 1944, travel-key-same-name-items), and such an offer serves only a door that takes this id. Absent (a floor seen, a
   * drop seen or a drop row by name): any door taking a key of that name.
   */
  id?: number;
  rooms: readonly string[];
  monster?: string;
  /**
   * B for a summoned dropper (nav-errand-summoned-droppers): the monster fought first, whose death brings `monster` into the
   * room (monster 180 at 7:1285, then 181). `rooms` are this one's spawn rooms.
   */
  by?: string;
  /**
   * Typed in the room for the item (S): a room script's `giveitem` line, with the line's tests (`gate`). With `monster`: typed to
   * bring that monster (a script's `summon`, `SpawnTable.called`), then fought there as a lair's (nav-gated-loop-level-way).
   */
  phrase?: string;
  /** S: the line's tests as a command move's, judged for the traveller before the offer is taken. */
  gate?: Extract<ExitGate, { k: "command" }>;
  /**
   * A shop's gear (`gearOffers`, nav-key-fetch-two-gear): bought at `rooms` for this many copper, when the purse covers it. Only
   * `keyFetchPlan`'s second try offers it.
   */
  copper?: number;
  /**
   * A fight's level (`dropperBand.ts` `offerLevel`: the dropper's, or the higher of a summoned one and the monster fought first),
   * stamped by `lairOffers`; absent when unknown or the player ruled the monster attack. `bandDroppers` reads it.
   */
  level?: number;
  /** Kept though above the character's band, as the nearest there is (`bandDroppers`; nav-loop-requirement-steps part 2). */
  above?: true;
}

/** One key taken on the way: where, and for a lair or a guard the monster fought there. */
export interface KeyStop {
  item: string;
  room: string;
  /** Set for a lair (B) or a guard (G): the monster fought there for the key. */
  monster?: string;
  /** B for a summoned dropper: the monster fought first, whose death brings `monster` (`KeyOffer.by`). */
  by?: string;
  /** Set for a room script's item (S): the phrase typed there for it. */
  phrase?: string;
  /**
   * A fight in a room the character can't leave by any exit without the key (`noWayOut`; travel-guard-fight-no-retreat, owner
   * s653): the ogre's Large Chamber 1:2238, entered one way. The confirmation says so and the runner never runs from that fight.
   */
  noWayOut?: true;
  /**
   * A shop buy on a fetch leg's own way (nav-key-fetch-leg-needs): `item` is gear bought at `room` for at most this many copper
   * (`gearBuyPlan`: a log raft for Darkbane's skiff room 17:1746, on the way to the platinum key).
   */
  copper?: number;
  /** The fight is above the character's level band, the nearest dropper there is (`KeyOffer.above`): the plan warns before Go. */
  above?: true;
}

/**
 * A fetch on the way: walk to `room` (`toKey`), take the key there, then on to the goal (`fromKey`). `more`: the keys a
 * second keyed door on the way needs, fetched in turn; `fromKey` then runs by them.
 */
export interface KeyFetch extends KeyStop {
  toKey: Route;
  fromKey: Route;
  more?: KeyStop[];
}

// No cap on keys (owner s769, "find all keys, whether it's 1 or 1000"): a plan fetches as many items, nested as deep, as its
// way takes. The search still ends: every nested or later fetch searches a strictly smaller offer list (the item being had,
// or the one given up on, is left out), so it stops at the last offer.

const keyNamesOf = new WeakMap<RoomGraph, Set<string>>();
/** Every item a door (`door` / `locked` gates' key) or a key exit (`key` gate) of the graph takes, lower-cased. */
export function doorKeyNames(graph: RoomGraph): ReadonlySet<string> {
  let out = keyNamesOf.get(graph);
  if (!out) {
    out = new Set();
    for (const n of graph.rooms.values()) {
      for (const e of movesOf(n)) {
        const g = e.gate;
        if (g?.k === "key") out.add(g.item.toLowerCase());
        else if ((g?.k === "door" || g?.k === "locked") && g.key) out.add(g.key.toLowerCase());
      }
    }
    keyNamesOf.set(graph, out);
  }
  return out;
}

/**
 * The item a step's exit takes, lower-cased, with a door's key id, when it is one of `items`; a typed phrase's carried item
 * too (travel-resident-opener-drop: the king crab claw for `dig sand`), and a cast exit's carried item (the golden idol for
 * 16:2273 east, travel-room-script-item-source).
 */
function stepNeeds(graph: RoomGraph, s: RouteStep, items: ReadonlySet<string>, who?: Traveller): { item: string; id?: number } | undefined {
  const exit = lapExit(graph, s);
  const g = exit?.gate;
  // A moving room that would move this character, left put by gear on offer (nav-key-fetch-two-gear): a group with nothing carried.
  if (who && exit?.drift?.stay?.carry && judgeDrift(exit.drift, { ...who, drops: false }) !== "pass") {
    const have = new Set(who.items!.map((i) => i.toLowerCase()));
    for (const group of exit.drift.stay.carry) {
      if (group.some((i) => have.has(i.toLowerCase()))) continue;
      const item = group.map((i) => i.toLowerCase()).find((i) => items.has(i));
      if (item) return { item };
    }
  }
  if (g?.k === "key") return items.has(g.item.toLowerCase()) ? { item: g.item.toLowerCase() } : undefined;
  const typed = g?.k === "command" ? g.needs.flatMap((x) => (x.k === "carry" && x.has ? [x.item] : []))
    : g?.k === "spell" ? (g.needs ?? []).flatMap((x) => (x.has ? [x.item] : []))
    : g?.k === "hidden" ? (g.open ?? []).flatMap((o) => [...(o.item ? [o.item] : []), ...(o.needs ?? []).flatMap((x) => (x.k === "carry" && x.has ? [x.item] : []))])
    : [];
  const item = typed.map((i) => i.toLowerCase()).find((i) => items.has(i));
  if (item) return { item };
  if ((g?.k !== "door" && g?.k !== "locked") || !g.key || !items.has(g.key.toLowerCase())) return undefined;
  return { item: g.key.toLowerCase(), ...(g.keyId ? { id: g.keyId } : {}) };
}

/** True when `o` serves a door wanting `want`: the same name, and the same id where both know it. */
const serves = (o: KeyOffer, want: { item: string; id?: number }) => o.item === want.item && (o.id === undefined || want.id === undefined || o.id === want.id);

/**
 * The fetch that opens a way to `goals` when there is none without it: for each key the way needs, a floor it was seen on
 * (A) before a phrase typed (S) before a lair or a guard (B, G). Null when the inventory is unknown, every key offered is
 * carried, or no offered key opens a way. Each leg may work levers in other rooms on the way (`openerPlan`), as the trip
 * itself does; a leg with no way of its own takes a fetch or a gear buy first, and a phrase that takes items the character
 * lacks has them fetched first (nav-key-fetch-leg-needs). The runner takes the first stop, then plans again.
 */
export function keyFetchPlan(graph: RoomGraph, from: string, goals: string | Iterable<string>, who: Traveller, offers: readonly KeyOffer[], opts: RouteOptions = {}): KeyFetch | null {
  if (!who.items) return null;
  const carried = new Set(who.items.map((i) => i.toLowerCase()));
  const all = offers.filter((o) => !carried.has(o.item) && o.rooms.length > 0);
  const goalList = typeof goals === "string" ? [goals] : [...goals];
  // No fetch opens a way: again with the gear that holds a moving room offered as shop buys (nav-key-fetch-two-gear: Graveyard
  // with no rope, the rope and grapple for the way and a log raft for the platinum key's leg).
  // Gear alone is no fetch: a way that only buys is planTrip's gear choice (`gearBuyPlan`, asked on the confirmation).
  const withGear = (fresh: readonly KeyOffer[]) => {
    if (who.copper === undefined || fresh.length === 0) return null;
    const g = fetchWays(graph, from, goalList, who, [...fresh, ...gearOffers(graph, who)], opts);
    return g && g.legs.some((l) => l.stop.copper === undefined) ? g : null;
  };
  const plan = (fresh: readonly KeyOffer[]) => fetchWays(graph, from, goalList, who, fresh, opts) ?? withGear(fresh);
  // nav-loop-requirement-steps part 2 (main s783): droppers that suit the level first, else the nearest, marked `above`; and
  // when those give no way, every dropper (the strong ones marked), so no key is given up for its droppers' level.
  const banded = bandDroppers(all, who);
  const w = plan(banded) ?? (banded.length !== all.length || banded.some((o) => o.above) ? plan(markAbove(all, who)) : null);
  if (!w || w.legs.length === 0) return null;
  const [first, ...rest] = w.legs;
  const fromKey = [...rest.map((l) => l.to), w.final].reduce(joined);
  return { ...first.stop, toKey: first.to, fromKey, ...(rest.length ? { more: rest.map((l) => l.stop) } : {}) };
}

/**
 * SYS-platform-beta/nav-gated-loop-lap-second-key: the first lap step this character can't take and has no way round (a locked
 * door whose key it lacks: Huge Cave's large iron key door 1:1794 east, on the Whole Area's lap behind the green key's gate),
 * with the fetch that gets its key from that step's room (`keyFetchPlan` to the step's next room). Null when the lap needs
 * none, or no offered source opens that step. The runner fetches it when the lap can't be walked (`travel.ts` headToKeyForLap).
 */
export function lapKeyFetch(graph: RoomGraph, steps: readonly RouteStep[], who: Traveller, offers: readonly KeyOffer[], opts: RouteOptions = {}): { fetch: KeyFetch; step: RouteStep } | null {
  for (const s of steps) {
    if (!lapStepRefused(graph, s, who) || reach(graph, s.from, [s.to], who, opts)) continue;
    const fetch = keyFetchPlan(graph, s.from, [s.to], who, offers, opts);
    return fetch ? { fetch, step: s } : null;
  }
  return null;
}

// cap: internal a lap's keyed doors are few (the Castle's Whole Area has two); this only stops a plan that never settles.
const LAP_KEYS_MAX = 8;

/**
 * Every key the lap needs in turn (nav-gated-loop-level-way): `lapKeyFetch` again with each fetched key in hand, the way the
 * runner fetches them (`travel.ts` headToKeyForLap plans again once a key is carried). The Castle's Whole Area: the adamantite
 * key for the Royal Throne Room, then the golden key the Vault Antechamber's guardian beast drops. Empty when the lap needs none
 * or the first has no source; a later key with no source ends the list there (the lap is then judged stuck).
 */
export function lapKeyFetches(graph: RoomGraph, steps: readonly RouteStep[], who: Traveller, offers: readonly KeyOffer[], opts: RouteOptions = {}): KeyFetch[] {
  const out: KeyFetch[] = [];
  let w = who;
  while (out.length < LAP_KEYS_MAX) {
    const f = lapKeyFetch(graph, steps, w, offers, opts);
    if (!f) break;
    const got = fetchItems(f.fetch);
    if (got.every((i) => w.items?.some((x) => x.toLowerCase() === i.toLowerCase()))) break;
    out.push(f.fetch);
    w = { ...w, items: [...(w.items ?? []), ...got] };
  }
  return out;
}

/** The items a fetch puts in hand, in turn (a buy stop's gear among them). */
export function fetchItems(f: KeyStop & { more?: readonly KeyStop[] }): string[] {
  return [f, ...(f.more ?? [])].map((k) => k.item);
}

/** A route, else one through levers in other rooms; null when neither. */
function reach(graph: RoomGraph, from: string, goals: readonly string[], who: Traveller, opts: RouteOptions): Route | null {
  const r = planRoute(graph, from, goals, who, opts);
  return isRoute(r) ? r : openerPlan(graph, from, goals, who, opts);
}

const joined = (a: Route, b: Route): Route => ({ steps: [...a.steps, ...b.steps], to: b.to, cost: a.cost + b.cost });

/** One stop in turn: the way there from the stop before it (or the start), and what is done there. */
interface Leg {
  stop: KeyStop;
  to: Route;
}

/** Stops in turn, then the way from the last one (or the start) to the goals; `who` is the traveller after the last stop. */
interface Ways {
  legs: Leg[];
  final: Route;
  who: Traveller;
}

/** The items fetched in turn, the traveller after; the last leg's stop is where it ends. */
interface Got {
  legs: Leg[];
  who: Traveller;
}

const waysCost = (w: Ways) => w.legs.reduce((c, l) => c + l.to.cost, w.final.cost);
const gotCost = (g: Got) => g.legs.reduce((c, l) => c + l.to.cost, 0);

/**
 * The gear a shop sells that opens a leg's way on its own (`gearBuyPlan`), bought on the way when the purse covers it: the log
 * raft for Darkbane's skiff room on the way to the platinum key (nav-key-fetch-leg-needs). The trip's own way buys its gear
 * before any fetch (`planTrip`, the runner's `headToShop`), so only a fetch leg's.
 */
function gearLeg(graph: RoomGraph, from: string, goals: readonly string[], who: Traveller, opts: RouteOptions): Ways | null {
  if (who.copper === undefined) return null;
  const b = gearBuyPlan(graph, from, goals, who, opts);
  if (!b || b.short) return null;
  return {
    legs: [{ stop: { item: b.item.toLowerCase(), room: b.toShop.to, copper: b.copper }, to: b.toShop }],
    final: b.fromShop,
    who: { ...who, items: [...who.items!, b.item], copper: who.copper - b.copper },
  };
}

/**
 * The way to `goals` through the items it takes that are offered, fetched in turn; null when none opens one. The way that takes
 * every offered item may need one that can't be fetched, or that only a longer chain of fetches gets (the amber talisman's
 * shortcut at 2:687 on the way to Lower Caverns' orb door), so the plan tries again without it, as often as it takes
 * (nav-errand-opener-items; no cap since nav-loop-key-drop-steer).
 */
function fetchWays(graph: RoomGraph, from: string, goals: readonly string[], who: Traveller, offers: readonly KeyOffer[], opts: RouteOptions): Ways | null {
  if (offers.length === 0) return null;
  const items = new Set(offers.map((o) => o.item));
  const withAll = reach(graph, from, goals, { ...who, items: [...who.items!, ...items] }, opts);
  if (!withAll) return null;
  const need = withAll.steps.map((s) => stepNeeds(graph, s, items, who)).find((k) => k !== undefined);
  if (!need) return null;
  const rest = offers.filter((o) => o.item !== need.item);
  const got = thenOn(graph, goals, rest, opts, getItem(graph, from, need, who, offers, opts));
  // A chained plan (more than one stop) is weighed against one without its first item, which may fetch less: the cheaper wins.
  if (got && got.legs.length === 1) return got;
  const without = fetchWays(graph, from, goals, who, rest, opts);
  if (!got || !without) return got ?? without;
  return waysCost(without) < waysCost(got) ? without : got;
}

/** From the last stop of `got` on to `goals`: straight, else the next keyed door's fetch in turn. */
function thenOn(graph: RoomGraph, goals: readonly string[], offers: readonly KeyOffer[], opts: RouteOptions, got: Got | null): Ways | null {
  if (!got) return null;
  const at = got.legs[got.legs.length - 1].stop.room;
  const r = reach(graph, at, goals, got.who, opts);
  if (r) return { legs: got.legs, final: r, who: got.who };
  const next = fetchWays(graph, at, goals, got.who, offers, opts);
  if (!next) return null;
  return { legs: [...got.legs, ...next.legs], final: next.final, who: next.who };
}

/**
 * How `need` is had from `from`: a source in reach (a floor first, A wins whenever it has the key; then a phrase typed, S, no
 * fight; then lairs and guards; a guard's key only for a door taking its id); else a phrase whose takes the character lacks, those
 * fetched first (the Room Of Change's device 7:1281: the cross, runed and skull keys for the dark temple key); else a source
 * whose way takes a fetch or a gear buy of its own (the Altar of Blood behind the dark temple key's door; Darkbane's skiff room).
 * A phrase whose line's tests fail for this traveller, even with what it takes, is no source.
 */
function getItem(graph: RoomGraph, from: string, need: { item: string; id?: number }, who: Traveller, offers: readonly KeyOffer[], opts: RouteOptions): Got | null {
  const others = offers.filter((o) => o.item !== need.item);
  const typed = (o: KeyOffer) => !!o.phrase && !o.monster && (!o.gate || commandPasses(o.gate, who));
  const bought = (o: KeyOffer) => o.copper !== undefined;
  const passes = [
    offers.filter((o) => serves(o, need) && !o.monster && !o.phrase && !bought(o)),
    offers.filter((o) => serves(o, need) && typed(o)),
    offers.filter((o) => serves(o, need) && bought(o) && o.copper! <= who.copper!),
    offers.filter((o) => serves(o, need) && o.monster),
  ];
  const sites = passes.map((pass) => {
    const at = new Map<string, KeyOffer>();
    for (const o of pass) for (const r of o.rooms) if (!at.has(r)) at.set(r, o);
    return at;
  });
  for (const at of sites) {
    if (at.size === 0) continue;
    const r = reach(graph, from, [...at.keys()], who, opts);
    if (r) return took(graph, need.item, at.get(r.to)!, r, [], who);
  }
  let best: Got | null = null;
  for (const o of offers) {
    if (!serves(o, need) || !o.phrase || o.monster || typed(o)) continue;
    const lack = lacking(o, who, others);
    if (!lack) continue;
    let cur = from;
    let w = who;
    const legs: Leg[] = [];
    for (const m of lack) {
      const g = getItem(graph, cur, { item: m }, w, others, opts);
      if (!g) break;
      legs.push(...g.legs);
      w = g.who;
      cur = g.legs[g.legs.length - 1].stop.room;
    }
    if (legs.length === 0 || !lack.every((m) => w.items!.some((i) => i.toLowerCase() === m))) continue;
    const r = reach(graph, cur, o.rooms, w, opts);
    if (!r) continue;
    const g = took(graph, need.item, o, r, legs, w);
    if (!best || gotCost(g) < gotCost(best)) best = g;
  }
  if (best) return best;
  for (const at of sites) {
    if (at.size === 0) continue;
    // No way straight there (tried above): a gear buy, else a fetch, of the leg's own (nav-key-fetch-leg-needs).
    const goals = [...at.keys()];
    const w = gearLeg(graph, from, goals, who, opts) ?? fetchWays(graph, from, goals, who, others, opts);
    if (w) return took(graph, need.item, at.get(w.final.to)!, w.final, w.legs, w.who);
  }
  return null;
}

/** The carried items a phrase takes that `who` lacks, when each is offered and the line passes with them; else null. */
function lacking(o: KeyOffer, who: Traveller, others: readonly KeyOffer[]): string[] | null {
  if (!o.gate) return null;
  const have = new Set(who.items!.map((i) => i.toLowerCase()));
  const lack = [...new Set(o.gate.needs.flatMap((x) => (x.k === "carry" && x.has && !have.has(x.item.toLowerCase()) ? [x.item.toLowerCase()] : [])))];
  if (lack.length === 0 || !lack.every((m) => others.some((x) => x.item === m))) return null;
  return commandPasses(o.gate, { ...who, items: [...who.items!, ...lack] }) ? lack : null;
}

/** `item` taken at the end of `r` from `o`, after `legs`: carried from then on, less what its phrase uses up. */
function took(graph: RoomGraph, item: string, o: KeyOffer, r: Route, legs: readonly Leg[], who: Traveller): Got {
  const stop: KeyStop = {
    item, room: r.to, ...(o.monster ? { monster: o.monster } : {}), ...(o.by ? { by: o.by } : {}), ...(o.phrase ? { phrase: o.phrase } : {}),
    ...(o.monster && noWayOut(graph, r.to, who) ? { noWayOut: true as const } : {}), ...(o.copper !== undefined ? { copper: o.copper } : {}),
    ...(o.above ? { above: true as const } : {}),
  };
  const used = new Set((o.gate?.needs ?? []).flatMap((x) => (x.k === "carry" && x.taken ? [x.item.toLowerCase()] : [])));
  const items = [...who.items!.filter((i) => !used.has(i.toLowerCase())), item];
  return { legs: [...legs, { stop, to: r }], who: { ...who, items, ...(o.copper !== undefined ? { copper: who.copper! - o.copper } : {}) } };
}

/**
 * The gear that keeps a moving room from moving its carrier (`RoomDrift.stay.carry`), as shop buys (nav-key-fetch-two-gear): each
 * group's cheapest item a shop sells and this character lacks, offered at every shop selling it at that shop's price. A buy
 * comes after a floor and a phrase, before a fight.
 */
export function gearOffers(graph: RoomGraph, who: Traveller): KeyOffer[] {
  const sellers = keySellers(graph, who);
  const cheapest = (k: string) => Math.min(...sellers.get(k)!.map((sl) => sl.copper));
  const picked = new Set<string>();
  for (const group of driftGroups(graph)) {
    const sold = group.filter((k) => sellers.has(k)).sort((a, b) => cheapest(a) - cheapest(b));
    if (sold.length) picked.add(sold[0]);
  }
  return [...picked].flatMap((item) => sellers.get(item)!.map((sl) => ({ item, rooms: [sl.room], copper: sl.copper })));
}

const driftGroupsOf = new WeakMap<RoomGraph, readonly (readonly string[])[]>();
/** Every distinct group of gear a moving room's spell keeps a carrier put with, lower-cased; cached per graph. */
function driftGroups(graph: RoomGraph): readonly (readonly string[])[] {
  let out = driftGroupsOf.get(graph);
  if (!out) {
    const seen = new Map<string, string[]>();
    for (const n of graph.rooms.values()) for (const e of n.exits) for (const g of e.drift?.stay?.carry ?? []) {
      const group = g.map((k) => k.toLowerCase()).sort();
      seen.set(group.join("\n"), group);
    }
    driftGroupsOf.set(graph, (out = [...seen.values()]));
  }
  return out;
}

const guardsOf = new WeakMap<RoomGraph, KeyOffer[]>();
/**
 * G's offers (travel-guarded-door-keys, owner s651): each keyed door's key at its own room, fought for with the room's guard
 * (`RoomNode.guard`), whatever the LOOPDROPS option. A monster the player set to avoid or ignore is left out. Also each item
 * the room's resident drops that a phrase typed there needs (`RoomNode.guardItems`, travel-resident-opener-drop, owner s652:
 * the king crab's claw at the Sandbar 16:287, 100%); unlike a door key that one is read from the drop table, since nothing
 * in the room says the monster holds it.
 */
export function guardOffers(graph: RoomGraph, rule: (monster: string) => string | undefined = () => undefined): KeyOffer[] {
  let all = guardsOf.get(graph);
  if (!all) {
    all = [];
    for (const n of graph.rooms.values()) {
      if (!n.guard) continue;
      const monster = n.guard.toLowerCase();
      for (const e of n.exits) {
        const g = e.gate;
        if ((g?.k !== "door" && g?.k !== "locked") || !g.key) continue;
        const item = g.key.toLowerCase();
        if (!all.some((o) => o.item === item && o.rooms[0] === n.key)) all.push({ item, ...(g.keyId ? { id: g.keyId } : {}), rooms: [n.key], monster });
      }
      for (const it of n.guardItems ?? []) {
        const item = it.toLowerCase();
        if (!all.some((o) => o.item === item && o.rooms[0] === n.key)) all.push({ item, rooms: [n.key], monster });
      }
    }
    guardsOf.set(graph, all);
  }
  return all.filter((o) => {
    const r = rule(o.monster!);
    return r !== "avoid" && r !== "ignore" && r !== "leave";
  });
}

const scriptsOf = new WeakMap<RoomGraph, KeyOffer[]>();
/**
 * S's offers (travel-room-script-item-source, owner s652): each item a room's script gives for a typed phrase
 * (`RoomNode.scriptItems`) that a way takes (`carriedNeedNames`), at that room, with the phrase and its line's tests. Built
 * once per graph.
 */
export function scriptOffers(graph: RoomGraph): KeyOffer[] {
  let all = scriptsOf.get(graph);
  if (!all) {
    all = [];
    const wanted = carriedNeedNames(graph);
    for (const n of graph.rooms.values()) {
      for (const s of n.scriptItems ?? []) {
        const item = s.item.toLowerCase();
        if (!wanted.has(item)) continue;
        all.push({ item, rooms: [n.key], phrase: s.phrase, gate: { k: "command", phrase: s.phrase, needs: s.needs, ...(s.before ? { before: s.before } : {}) } });
      }
    }
    scriptsOf.set(graph, all);
  }
  return all;
}

const carriedOf = new WeakMap<RoomGraph, Set<string>>();
/**
 * Every item a way of the graph takes carried, lower-cased: door keys (`doorKeyNames`) and the carried items a phrase, a concealed
 * exit's opener or a cast exit's outcome needs; and what a phrase giving one of those takes carried, in turn.
 */
export function carriedNeedNames(graph: RoomGraph): ReadonlySet<string> {
  let out = carriedOf.get(graph);
  if (!out) {
    out = new Set(doorKeyNames(graph));
    const add = (needs: readonly { k: string; item?: string; has?: boolean }[] | undefined) => {
      for (const x of needs ?? []) if (x.k === "carry" && x.has && x.item) out!.add(x.item.toLowerCase());
    };
    for (const n of graph.rooms.values()) {
      for (const e of movesOf(n)) {
        const g = e.gate;
        if (g?.k === "command" || g?.k === "spell") add(g.needs);
        else if (g?.k === "hidden") for (const o of g.open ?? []) {
          if (o.item) out.add(o.item.toLowerCase());
          add(o.needs);
        }
      }
    }
    // nav-key-fetch-leg-needs: what a phrase that gives a wanted item takes carried is wanted too, in turn (the dark temple key's
    // device 7:1281 takes the cross, runed and skull keys; the sleazy shopkeeper's moldy key, the dark blue orb).
    const sources = [...graph.rooms.values()].flatMap((n) => n.scriptItems ?? []);
    for (let grew = true; grew;) {
      grew = false;
      for (const s of sources) {
        if (!out.has(s.item.toLowerCase())) continue;
        for (const x of s.needs) if (x.k === "carry" && x.has && !out.has(x.item.toLowerCase())) {
          out.add(x.item.toLowerCase());
          grew = true;
        }
      }
    }
    carriedOf.set(graph, out);
  }
  return out;
}

/**
 * Each monster's spawn rooms (`map:room`) by lower-cased name, from the catalogue's spawn table; built once per table. A room that
 * lists it but never makes it counts too (`listedRooms`): it may have walked in.
 */
const spawnRoomsOf = new WeakMap<SpawnTable, Map<string, string[]>>();
export function spawnRooms(table: SpawnTable): ReadonlyMap<string, readonly string[]> {
  let out = spawnRoomsOf.get(table);
  if (!out) {
    out = new Map();
    for (const [room, set] of listedRooms(table)) {
      for (const m of table.sets[set]?.m ?? []) {
        const name = table.monsters[m]?.name.toLowerCase();
        if (!name) continue;
        const list = out.get(name) ?? [];
        if (!list.includes(room)) list.push(room);
        out.set(name, list);
      }
    }
    spawnRoomsOf.set(table, out);
  }
  return out;
}

/** Each monster's spawn rooms (`map:room`) by record number, for the spawn table's monsters that carry one; built once per table. */
const spawnRoomsByIdOf = new WeakMap<SpawnTable, Map<number, string[]>>();
export function spawnRoomsById(table: SpawnTable): ReadonlyMap<number, readonly string[]> {
  let out = spawnRoomsByIdOf.get(table);
  if (!out) {
    out = new Map();
    for (const [room, set] of listedRooms(table)) {
      for (const m of table.sets[set]?.m ?? []) {
        const id = table.monsters[m]?.id;
        if (id === undefined) continue;
        const list = out.get(id) ?? [];
        if (!list.includes(room)) list.push(room);
        out.set(id, list);
      }
    }
    spawnRoomsByIdOf.set(table, out);
  }
  return out;
}

/**
 * B's offers: each monster that drops a key some door takes, at its spawn rooms, and at the spawn rooms of a monster whose
 * death brings it (`SpawnTable.summons`, with `by`). `seen`: what this character saw it drop (monster -> keys); `data`: the
 * engine's drop rows (only in `data` mode). A monster the player set to avoid or ignore is left out (either one of a summon),
 * and so is one with no room. `dataById` (loop-drops-same-name-monsters): the engine's rows by monster record number; in `data` mode a
 * monster the table knows by id takes its rooms from that id's own spawns (same-name monsters drop different things); a name the
 * table carries no id for, or an answer without ids (an older engine), stays by name.
 */
export function lairOffers(
  mode: LoopDrops, keys: ReadonlySet<string>, table: SpawnTable | undefined,
  seen: Readonly<Record<string, readonly string[]>>, data: Readonly<Record<string, readonly DropRow[]>>,
  rule: (monster: string) => string | undefined = () => undefined,
  dataById: Readonly<Record<string, readonly DropRow[]>> = {},
): KeyOffer[] {
  if (mode === "off" || !table) return [];
  const lairs = spawnRooms(table);
  const out: KeyOffer[] = [];
  const off = (m: string) => {
    const r = rule(m);
    return r === "avoid" || r === "ignore" || r === "leave";
  };
  const add = (monster: string, item: string, own?: readonly string[]) => {
    const m = lairName(monster.toLowerCase(), lairs);
    const k = item.toLowerCase();
    if (!keys.has(k) || off(m)) return;
    const rooms = own ?? lairs.get(m);
    const had = out.find((o) => o.monster === m && o.item === k && !o.by);
    if (had && own) {
      // another monster of this name that drops it too: its rooms join the offer
      const more = own.filter((r) => !had.rooms.includes(r));
      if (more.length) had.rooms = [...had.rooms, ...more];
    } else if (rooms?.length && !had) out.push({ item: k, rooms: own ? [...own] : rooms, monster: m });
    // nav-gated-loop-level-way: a monster a room script brings is had in that room, after its phrase (the runner types it
    // once, then fights: travel.ts keyStep).
    for (const c of table.called ?? []) {
      if (c.m === m && !out.some((o) => o.monster === m && o.item === k && o.phrase === c.phrase)) out.push({ item: k, rooms: [c.at], monster: m, phrase: c.phrase });
    }
    // nav-errand-summoned-droppers: a monster another brings as it dies is had where that one spawns, fought first.
    for (const s of table.summons ?? []) {
      const at = s.m === m ? lairs.get(s.by) : undefined;
      if (at?.length && !off(s.by) && !out.some((o) => o.monster === m && o.item === k && o.by === s.by)) out.push({ item: k, rooms: at, monster: m, by: s.by });
    }
  };
  const byIdRooms = mode === "data" ? spawnRoomsById(table) : undefined;
  const nameOfId = new Map<number, string>();
  if (byIdRooms) for (const x of table.monsters) if (x.id !== undefined) nameOfId.set(x.id, x.name.toLowerCase());
  const asked = byIdRooms && Object.keys(dataById).length > 0;
  const idNames = new Set(nameOfId.values());
  const source: (readonly [string, readonly string[], readonly string[] | undefined])[] = mode === "data"
    ? Object.entries(data).filter(([m]) => !asked || !idNames.has(m)).map(([m, rows]) => [m, rows.filter((r) => r.chance > 0).map((r) => r.item), undefined] as const)
    : Object.entries(seen).map(([m, items]) => [m, items, undefined] as const);
  if (asked) {
    for (const [id, rows] of Object.entries(dataById)) {
      const name = nameOfId.get(Number(id));
      const at = byIdRooms.get(Number(id));
      if (name && at?.length) source.push([name, rows.filter((r) => r.chance > 0).map((r) => r.item), at]);
    }
  }
  for (const [m, items, own] of source) for (const item of items) add(m, item, own);
  // nav-loop-requirement-steps part 2: each fight's level for `bandDroppers`; a monster the player ruled attack carries none
  // (the player's own rule wins, main s783).
  // A table with no calibration (a hand-made one) rates nothing: every fight then counts as fitting.
  const levels = table.calibration ? dropperLevels(table) : new Map<string, number>();
  return out.map((o) => {
    if (o.monster === undefined || rule(o.monster) === "attack" || (o.by && rule(o.by) === "attack")) return o;
    const level = offerLevel(levels, o.monster, o.by);
    return level === undefined ? o : { ...o, level };
  });
}

/**
 * The spawn table's name for a monster as the room or the kill line showed it: a spawn's own name is the template's with words
 * in front ("small mummy" for the mummy; every one of spawnmonsters' variants), so the longest table name it ends in.
 */
export function lairName(shown: string, lairs: ReadonlyMap<string, unknown>): string {
  if (lairs.has(shown)) return shown;
  let best = shown;
  for (const name of lairs.keys()) if (shown.endsWith(` ${name}`) && (best === shown || name.length > best.length)) best = name;
  return best;
}

/** True when a monster shown in a room (`small mummy`) is the one a lair fetch fights (`mummy`). */
export function isMonster(shown: string, monster: string): boolean {
  const m = shown.toLowerCase();
  return m === monster || m.endsWith(` ${monster}`);
}

/** A kill this character made: its running count (`sessionKills`), the monster it was fighting, and where. */
export interface KillSeen {
  n: number;
  monster: string;
  room: string | null;
}

/**
 * A: the door keys this character saw on each room's floor this sitting (forgotten on a reload), as the last look at each
 * room showed them. Also credits a key that showed after a kill to the monster killed (for the seen-drops memory).
 */
export class SeenKeys {
  private readonly rooms = new Map<string, Set<string>>();
  private pending: { monster: string; room: string; before: Set<string>; credited: Set<string> } | null = null;
  private lastKill = -1;

  /** A kill line: the next look at that room credits a key new to its floor to `kill.monster`. */
  kill(kill: KillSeen | null | undefined): void {
    if (!kill || kill.n === this.lastKill) return;
    this.lastKill = kill.n;
    if (!kill.room || !kill.monster) {
      this.pending = null;
      return;
    }
    this.pending = { monster: kill.monster.toLowerCase(), room: kill.room, before: new Set(this.rooms.get(kill.room) ?? []), credited: new Set() };
  }

  /** The floor of `room` as shown (ground entries); returns the key drops credited to the kill made here. */
  see(room: string, ground: readonly string[], keys: ReadonlySet<string>): { monster: string; item: string }[] {
    const now = new Set(ground.map((g) => groundEntry(g).name.toLowerCase()).filter((n) => keys.has(n)));
    if (now.size) this.rooms.set(room, now);
    else this.rooms.delete(room);
    const p = this.pending;
    if (!p) return [];
    if (p.room !== room) {
      this.pending = null;
      return [];
    }
    const out: { monster: string; item: string }[] = [];
    for (const k of now) {
      if (p.before.has(k) || p.credited.has(k)) continue;
      p.credited.add(k);
      out.push({ monster: p.monster, item: k });
    }
    return out;
  }

  /** A's offers: each key with the rooms it was last seen on the floor of. */
  offers(): KeyOffer[] {
    const by = new Map<string, string[]>();
    for (const [room, keys] of this.rooms) for (const k of keys) by.set(k, [...(by.get(k) ?? []), room]);
    return [...by].map(([item, rooms]) => ({ item, rooms }));
  }
}

/**
 * Why no key can be had: none carried, sold, seen on a floor or (by the sysop's option) known to drop. `way` starts it:
 * "the way on" on a running trip's stop line (`keyStopLine`), "The way there" in the Travel window.
 */
export function keyNeedText(item: string, mode: LoopDrops, way = "The way there"): string {
  const where = mode === "off"
    ? "You haven't seen one on the floor."
    : mode === "data"
      ? "You haven't seen one on the floor, and no monster you can reach drops one."
      : "You haven't seen one on the floor, and you haven't seen a monster drop one.";
  return `${way} needs the ${item}. ${where}`;
}

/** The running trip's stop line: "Stopped: the way on needs the jail key. You haven't seen one anywhere yet." */
export function keyStopLine(item: string, mode: LoopDrops): string {
  return `Stopped: ${keyNeedText(item, mode, "the way on")}`;
}

/**
 * The carried item a route's refusal names (a door's key, or an opener item such as Lower Caverns' orb), when no shop sells it;
 * else null. Any item a way takes carried (`carriedNeedNames`), since floors and lairs are searched for each (nav-errand-opener-items).
 */
export function unsoldKeyNeeded(graph: RoomGraph, why: string, sold: ReadonlyMap<string, unknown>): string | null {
  const need = carriedNeeded(graph, why);
  return need && !sold.has(need.toLowerCase()) ? need : null;
}

/** The carried item (a key, an opener) a route's refusal names, sold or not; else null ("needs more Strength" is not one). */
export function carriedNeeded(graph: RoomGraph, why: string): string | null {
  const need = /^needs (.+)$/.exec(why)?.[1];
  return need && carriedNeedNames(graph).has(need.toLowerCase()) ? need : null;
}

/**
 * True when `who` can't leave `room` by any of its exits (travel-guard-fight-no-retreat, owner s653): the test the runner's
 * run makes (travel.ts `flee`, its last fallback: a route to any room an exit lands in), on the map alone. `who` is the
 * traveller without the key fought for here, so a locked door it can't bash or pick is no way out. A room missing from the
 * graph is never called one.
 */
export function noWayOut(graph: RoomGraph, room: string, who: Traveller): boolean {
  const n = graph.rooms.get(room);
  if (!n) return false;
  const out = movesOf(n).map(exitLands).filter((r) => r !== room);
  return out.length === 0 || !isRoute(planRoute(graph, room, out, who));
}
