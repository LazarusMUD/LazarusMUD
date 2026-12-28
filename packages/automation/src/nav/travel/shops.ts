/** Travel runner: the shop trips (a key item, gear, a light, the starter kit, Sell Over and Restock To). */

import type { ReasonWords } from "../../automation/reasons.js";
import { planRoute, isRoute, stepKey, type RouteStep } from "../route.js";
import { keyBuyPlan, lapKeyBuy, type KeyBuy } from "../routeKeys.js";
import { gearBuyPlan, gearPairPlan, lapGearAhead, lightBuyPlan } from "../routeGear.js";
import { buyFits, kitDue, restockDue, restocksDue, tradeDue, tradeWaitWords, type TripWayIn } from "../errands.js";
import { kitStep } from "../errandSteps.js";
import { carryCap } from "../loot.js";
import { carriedNeeded } from "../keyDetour.js";
import { copperOf, TRADE_RETRY_MS } from "./limits.js";
import type { KitItem, TravelView } from "./types.js";
import type { RoomGraph } from "../../model/stream/room-graph.js";
import type { TradeLine } from "../../model/stream/rooms-layout.js";
import type { TravelState } from "./state.js";
import type { Parts } from "./parts.js";

/** A shop's line for one item, and its room. */
type Seller = TradeLine & { room: string };

/** Each map's shop lines by item, read once: `Shops.tradeWait` asks on every update while a trip is due. */
const sellersByGraph = new WeakMap<RoomGraph, Map<string, Seller[]>>();
function sellersOf(graph: RoomGraph): Map<string, Seller[]> {
  let by = sellersByGraph.get(graph);
  if (!by) {
    by = new Map();
    for (const n of graph.rooms.values())
      for (const t of n.trades ?? []) {
        const item = t.item.toLowerCase();
        by.set(item, [...(by.get(item) ?? []), { ...t, room: n.key }]);
      }
    sellersByGraph.set(graph, by);
  }
  return by;
}

export class Shops {
  constructor(
    private readonly s: TravelState,
    private readonly parts: Pick<Parts, "lines" | "ways" | "planner" | "purse" | "training" | "light">,
  ) {}

  /**
   * SYS-platform-beta/trip-key-buy: for a bank or trainer trip with no way (`r`), the key item buy that opens one to the first
   * goal set it can (`keyBuyPlan`; a trainer trip passes its fee tiers, cheapest first), and the item the no-way answer names.
   */
  tripKey(v: TravelView, sets: readonly (readonly string[])[], r: ReturnType<typeof planRoute> | null): { buy: (KeyBuy & { goals: readonly string[] }) | null; way: Pick<TripWayIn, "buy" | "bought" | "fits" | "needs"> } {
    if (r && isRoute(r)) return { buy: null, way: { buy: null, bought: false, fits: true, needs: null } };
    const room = v.room!;
    const who = this.s.who();
    let buy: (KeyBuy & { goals: readonly string[] }) | null = null;
    for (const goals of sets) {
      const b = goals.length ? keyBuyPlan(this.s.graph, room, goals, who, this.parts.ways.avoiding()) : null;
      if (b) {
        buy = { ...b, goals };
        break;
      }
    }
    // Only a carried item (a key, an opener) is named, never a want of Strength or a spell.
    const needs = r ? carriedNeeded(this.s.graph, r.why) : null;
    return {
      buy,
      way: {
        buy: buy && { item: buy.item, steps: buy.toShop.steps.length + buy.fromShop.steps.length },
        bought: !!buy && this.s.keysBought.has(buy.item.toLowerCase()), fits: !buy || this.buyFits(v, buy.item), needs: needs ?? buy?.item ?? null,
      },
    };
  }

  /** trip-key-buy: the trip (already set) waits while its key item is bought; `bought` then plans the way on to it. */
  tripBuy(buy: KeyBuy, note: string): true {
    const shops = [...this.s.graph.rooms.values()].filter((n) => n.sells?.some((sl) => sl.item.toLowerCase() === buy.item.toLowerCase() && sl.copper <= buy.copper)).map((n) => n.key);
    this.s.buyTrip = { goals: shops, item: buy.item, copper: buy.copper, note };
    this.s.leg = "buy";
    this.s.route = buy.toShop.steps;
    this.s.index = 0;
    this.s.note = note;
    return true;
  }

  /**
   * What is due at a shop (automation-item-economy), as the lines to type there: a `sell` per one carried over Sell Over,
   * if the shop stocks the item (a shop buys only what it stocks: engine `commands/shop.ts` shopBuysItem); then a `buy` per
   * one under Restock To, capped by Pick Up (`limits`), the carry cap and the coins on hand, at the item's dearest price,
   * where the shop ever has one (`TradeLine.never`). `room` null: anywhere (whether anything is due at all).
   * `start`: only what may start a trip or pick its shop (`restockDue`); without it, a top-up of the rest too, after what is due.
   */
  tradeLines(v: TravelView, room: string | null, start = false): string[] {
    const lines: string[] = [];
    const at = room === null ? null : this.s.graph.rooms.get(room)?.trades ?? [];
    const line = (item: string) => (at === null ? this.tradeShops(item, false).length ? { item, copper: 0 } : undefined
      : at.find((t) => t.item.toLowerCase() === item));
    const have = (item: string) => v.carried.get(item) ?? 0;
    let weight = v.weight?.carried ?? 0;
    for (const [item, keep] of this.s.loot.sellOver ?? []) {
      const t = line(item);
      if (!t) continue;
      for (let n = have(item); n > keep; n--) {
        lines.push(`sell ${t.item}`);
        weight -= this.s.loot.weights.get(item) ?? 0;
      }
    }
    let copper = copperOf(v.purse);
    const cap = this.restockCap(v);
    const rows = [...(this.s.loot.restockTo ?? [])].map(([item, want]) => ({ item, top: Math.min(want, this.s.loot.limits?.get(item) ?? Infinity), due: restockDue(this.s.loot, item, have(item)) }));
    // loop-replaces-its-light: the light the trip is for comes first, whether or not a Loot row asks for it.
    const light = this.s.light.buy;
    if (light) rows.splice(0, rows.length, { item: light.item, top: light.want, due: true }, ...rows.filter((r) => r.item !== light.item));
    for (const { item, top } of [...rows.filter((r) => r.due), ...(start ? [] : rows.filter((r) => !r.due))]) {
      const lot = top - have(item);
      // loot-restock-at: the last trip left this one short, so the next waits until the coins and the load allow the whole lot.
      const short = start && have(item) >= (this.s.restockShort.get(item) ?? Infinity);
      if (short && lot > 0 && weight + lot * (this.s.loot.weights.get(item) ?? 0) > cap) continue;
      const each = short && lot > 0 ? copper / lot : copper;
      const t = at === null ? this.tradeShops(item, true, each).length ? { item, copper: 0, never: undefined } : undefined
        : at.find((x) => x.item.toLowerCase() === item);
      if (!t || t.never || t.copper > each) continue;
      const w = this.s.loot.weights.get(item) ?? 0;
      for (let n = have(item); n < top && copper >= t.copper && weight + w <= (light?.item === item && n === 0 ? this.lightCap(v) : cap); n++) {
        lines.push(`buy ${t.item}`);
        copper -= t.copper;
        weight += w;
      }
    }
    return lines;
  }

  /**
   * SYS-platform-beta/loot-restock-at-no-trip: why a loop on its lap makes no shop trip that is due, for the run line; null when
   * nothing is due or the trip is about to start. The last case is any other reason: the last trip ended with it still due.
   */
  tradeWait(v: TravelView): ReasonWords | null {
    if (this.s.target.kind !== "loop" || v.carriedSeen === 0 || this.parts.training.onTrip()) return null;
    if (this.s.tradeSkip) return this.s.tradeSkip;
    const cap = this.restockCap(v);
    const copper = copperOf(v.purse);
    for (const { item, lot } of restocksDue(this.s.loot, v.carried)) {
      const wait = (why: string, short?: string) => tradeWaitWords(`buy ${item}`, why, short);
      const prices = this.sellers(item).filter((t) => !t.never).map((t) => t.copper);
      if (!prices.length) return wait("no shop sells it");
      // After a trip that came back short, the next one waits for the whole lot (`tradeLines`).
      const n = (v.carried.get(item) ?? 0) >= (this.s.restockShort.get(item) ?? Infinity) ? lot : 1;
      if ((v.weight?.carried ?? 0) + n * (this.s.loot.weights.get(item) ?? 0) > cap) return wait(`over your Pick Up While Carrying limit (${this.s.settings.pickupLimit}%)`, "too heavy");
      if (n * Math.min(...prices) > copper) return wait("not enough coins");
      if (this.s.tradeDone) return wait("the last trip fell short", "trip fell short");
    }
    return null;
  }

  /**
   * automation-silent-feature-sweep (c): why a loop keeps what is over Sell Over, for the run line, the first such item only: no shop
   * trades it, or the last trip came back with it. A trip that couldn't set out is `tradeWait`'s.
   */
  sellWait(v: TravelView): ReasonWords | null {
    if (this.s.target.kind !== "loop" || v.carriedSeen === 0 || this.parts.training.onTrip()) return null;
    for (const [item, keep] of this.s.loot.sellOver ?? []) {
      if ((v.carried.get(item) ?? 0) <= keep) continue;
      if (!this.sellers(item).length) return { text: `no shop buys ${item}` };
      if (this.s.sellLeft.has(item)) return { text: `couldn't sell ${item}` };
    }
    return null;
  }

  /** The shop rooms that trade `item` (lower case); `buy`: only where one is ever for sale at a price `copper` covers. */
  private tradeShops(item: string, buy: boolean, copper = 0): string[] {
    return this.sellers(item).filter((t) => !buy || (!t.never && t.copper <= copper)).map((t) => t.room);
  }

  /** Every shop line on the map that trades `item` (lower case). */
  private sellers(item: string): readonly Seller[] {
    return sellersOf(this.s.graph).get(item) ?? [];
  }

  /** The most weight a restock may load the player to: Pick Up While Carrying (owner s629: no automated buy passes it). */
  private restockCap(v: TravelView): number {
    return v.weight && v.weight.max > 0 ? carryCap(v.weight.max, this.s.settings.pickupLimit) : Infinity;
  }

  /**
   * loop-replaces-its-light: the most carried with one light in place of the one burnt out. It takes back the weight just lost, so Pick Up While
   * Carrying doesn't hold it (a heavy fighter is over the default already); a spare stays under it. Never past what the character can carry.
   */
  private lightCap(v: TravelView): number {
    return v.weight && v.weight.max > 0 ? carryCap(v.weight.max, 100) : Infinity;
  }

  lightFits(v: TravelView, item: string): boolean {
    return (v.weight?.carried ?? 0) + (this.s.loot.weights.get(item) ?? 0) <= this.lightCap(v);
  }

  /** A loop with something over Sell Over or under Restock To that a shop can take or sell, and no trip since nothing was. */
  wantsTrade(v: TravelView): boolean {
    const d = tradeDue({
      free: this.s.target.kind === "loop" && !(this.s.tradeTrip || this.s.bankTrip || this.s.trainTrip || this.s.buyTrip || this.s.shopFirst || this.s.keyTrip),
      rules: !!(this.s.loot.sellOver?.size || this.s.loot.restockTo?.size), carriedSeen: v.carriedSeen > 0, inCombat: !!v.inCombat,
      tradeDone: this.s.tradeDone, retry: () => this.retryTrade(v), lines: () => this.tradeLines(v, null, true).length > 0,
    });
    if (d.reset) {
      this.s.tradeDone = false;
      this.s.tradeSkip = null;
    }
    return d.due;
  }

  /**
   * SYS-platform-beta/loop-waits-in-the-dark: the last trip came to nothing `TRADE_RETRY_MS` ago and what was due still is. A trip that
   * found no way is only planned again; one that got there is walked again only to buy (a sale a shop refused, it refuses again).
   */
  private retryTrade(v: TravelView): boolean {
    if (this.s.now() < this.s.tradeAgain) return false;
    return this.s.tradeSkip !== null || this.tradeLines(v, null, true).some((l) => l.startsWith("buy "));
  }

  /** Sets out for the nearest shop where something due can be done (`tradeLines`); none in reach: carries on. */
  headToTrade(v: TravelView): void {
    this.s.tradeDone = true;
    this.s.tradeAgain = this.s.now() + TRADE_RETRY_MS;
    this.s.tradeSkip = null;
    this.s.sellLeft = new Set();
    const goals = [...this.s.graph.rooms.values()].filter((n) => n.trades && this.tradeLines(v, n.key, true).length > 0).map((n) => n.key);
    if (!this.wayToShop(v.room!, goals, "heading to the shop")) {
      const deadly = this.parts.ways.openSteps(v.room!, goals) !== null;
      const line = this.tradeLines(v, null, true)[0] ?? "trade";
      this.s.tradeSkip = deadly ? tradeWaitWords(line, "every route to a shop is deadly", "only deadly ways") : tradeWaitWords(line, "no shop you can reach", "no shop in reach");
      if (deadly) this.parts.ways.tripSkipped("every way to a shop that trades what's due goes through deadly rooms, carrying on");
      else this.s.note = "no shop you can reach trades what's due, carrying on";
    }
  }

  /** Sets the trade trip on its way to the nearest of `goals`, deadly rooms shut; false, with nothing changed, when no way leads there. */
  wayToShop(room: string, goals: readonly string[], note: string, refused = new Set<string>()): boolean {
    const r = goals.length ? this.parts.ways.planAround(room, goals) : null;
    if (!r || !isRoute(r)) return false;
    this.s.tradeTrip = { goals, lines: null, refused };
    this.s.leg = "trade";
    this.s.route = r.steps;
    this.s.index = 0;
    this.s.note = note;
    return true;
  }

  /**
   * After the trade trip's `i`: on to the next shop that buys what is left (`tradeOnward`), else back to the loop. A refused sale or
   * buy shows in the game's answer; the next mark tries again.
   */
  tradeBack(v: TravelView): void {
    this.parts.light.shopDone(v);
    if (this.tradeOnward(v)) return;
    this.s.tradeTrip = null;
    this.s.tradeAgain = this.s.now() + TRADE_RETRY_MS;
    this.s.restockShort = new Map([...(this.s.loot.restockAt ?? [])].flatMap(([item, at]) => {
      const held = v.carried.get(item) ?? 0;
      return held <= at && at < (this.s.loot.restockTo?.get(item) ?? 0) ? [[item, held] as const] : [];
    }));
    this.s.sellLeft = new Set(this.overSell(v));
    this.s.note = "done at the shop";
    this.parts.planner.plan(v.room!);
  }

  /** The items carried over Sell Over (lower case). */
  private overSell(v: TravelView): string[] {
    return [...(this.s.loot.sellOver ?? [])].flatMap(([item, keep]) => ((v.carried.get(item) ?? 0) > keep ? [item] : []));
  }

  /**
   * SYS-platform-beta/automation-sell-trip-one-shop: the trip goes on to the nearest other shop that buys something still over Sell
   * Over. What this shop trades and is still carried it refused, and the trip goes on to no shop for that (another would refuse it too): so
   * each shop is visited once and the trip ends. False: nothing left to sell, or no way to a shop that buys it.
   */
  private tradeOnward(v: TravelView): boolean {
    const trip = this.s.tradeTrip;
    if (!trip) return false;
    const left = this.overSell(v);
    for (const item of left) if (this.tradeShops(item, false).includes(v.room!)) trip.refused.add(item);
    const goals = [...new Set(left.filter((item) => !trip.refused.has(item)).flatMap((item) => this.tradeShops(item, false)))];
    return this.wayToShop(v.room!, goals, "heading to the next shop", trip.refused);
  }

  /** Whether one more of `item` stays under the pickup cap (unknown weight or item weight: allowed, as `planLoot`). */
  buyFits(v: TravelView, item: string): boolean {
    return buyFits(v.weight, this.s.loot.weights.get(item.toLowerCase()) ?? 0, this.s.settings.pickupLimit);
  }

  /**
   * After `buy <item>` and the `i` that follows it (the client reads what is carried only from a listing): the item listed
   * means it took, and the trip re-plans with it; else the run stops with the game's answer on screen.
   */
  bought(): void {
    const trip = this.s.buyTrip!;
    this.s.buyTrip = null;
    if (!this.s.who().items?.some((i) => i.toLowerCase() === trip.item.toLowerCase())) {
      if (trip.kit) {
        // A bot's gear is never worth stopping for (sold out, the price went up): it plays on without it.
        this.s.kitDone.add(trip.item.toLowerCase());
        this.s.note = `couldn't buy a ${trip.item}, carrying on`;
        this.parts.planner.plan(this.s.at!);
        return;
      }
      this.parts.lines.stop(`Stopped: buying a ${trip.item} didn't take (see the game's answer).`);
      return;
    }
    this.s.note = `bought a ${trip.item}`;
    // party-key-items: each member needs its own key item; the party stands in the shop, so ask them here.
    if (!trip.kit) this.s.itemsDue = true;
    // trip-key-buy: a bank or trainer trip waited on this buy; its way now takes the item, so it is asked about again as it
    // sets out from here (`tripFunds`), the shop named, and members lacking one buy here.
    if (this.s.bankTrip || this.s.trainTrip) this.s.tripAsked = null;
    if (trip.lap) {
      // Back to the lap step that wants it: the loop's way on from there goes through it now.
      this.s.avoidExits.delete(stepKey(trip.lap.rejoin));
      this.s.rejoinAt = trip.lap.rejoin;
      this.s.index = 0;
      this.parts.planner.travelTo(this.s.at!, [trip.lap.rejoin.from], "approach");
      return;
    }
    this.parts.planner.plan(this.s.at!);
  }

  /**
   * A lap that can't be walked for want of a key item a shop in reach sells (SYS-platform-beta/key-item-auto-buy-loops,
   * owner s479: like the toll top-up, before the lap): set out to buy one (false = none to buy, or one bought this lap).
   */
  headToShopForLap(room: string, steps: readonly RouteStep[]): boolean {
    const who = this.s.who();
    const need = lapKeyBuy(this.s.graph, steps, who, this.parts.ways.avoiding());
    if (!need || who.copper === undefined) return false;
    const mark = `${need.item.toLowerCase()}@${this.s.lap}`;
    if (this.s.keysBought.has(mark)) return false;
    const shops = [...this.s.graph.rooms.values()].filter((n) => n.sells?.some((sl) => sl.item.toLowerCase() === need.item.toLowerCase() && sl.copper <= who.copper!)).map((n) => n.key);
    const r = this.parts.ways.planAround(room, shops);
    if (!isRoute(r)) return false;
    this.s.buyTrip = { goals: shops, item: need.item, copper: need.copper, lap: { mark, rejoin: need.step } };
    this.s.leg = "buy";
    this.s.route = r.steps;
    this.s.index = 0;
    this.s.note = `heading to buy a ${need.item} for the lap`;
    return true;
  }

  /**
   * SYS-platform-beta/nav-lap-gear-before-one-way: gear a lap's moving room wants that no shop in the lap's reach sells (Inner
   * Sanctum's raft, behind the harness drop), bought before the way (`lapGearAhead`); the buy leg's end plans the way on.
   * False: the lap needs none, or it was bought this run.
   */
  headToShopAhead(room: string): boolean {
    if (this.s.target.kind !== "loop") return false;
    const who = this.s.who();
    const need = lapGearAhead(this.s.graph, room, this.s.target.steps, who, this.parts.ways.avoiding());
    if (!need || this.s.keysBought.has(need.item.toLowerCase())) return false;
    this.s.buyTrip = { goals: [need.toShop.to], item: need.item, copper: need.copper };
    this.s.leg = "buy";
    this.s.route = need.toShop.steps;
    this.s.index = 0;
    this.s.note = `heading to buy a ${need.item} for the loop`;
    return true;
  }

  /**
   * No route without a key item a shop in reach sells (`keyBuyPlan`): set out to buy it (false = none to buy). Only on the
   * way to a destination or a loop, once per item a run.
   */
  headToShop(room: string, goals: readonly string[]): boolean {
    const who = this.s.who();
    // A run on the gear choice buys one moving room's gear even when the way crosses two (`gearBuyPlan`; a short purse buys none).
    // On the "drop" choice too (nav-lap-gear-before-one-way): Crystal Lake's way takes the drop, then a lake raft.
    // nav-two-gear-buy-first: the gear choice's way may want two items (Crystal Lake without the drop: rope and grapple, then a
    // raft): the pair's first is bought here, and the next re-plan buys the second as a one-item gear buy.
    const gear = who.buyGear || who.drops ? gearBuyPlan(this.s.graph, room, goals, who, this.parts.ways.avoiding()) : null;
    const pair = !gear && who.buyGear ? gearPairPlan(this.s.graph, room, goals, who, this.parts.ways.avoiding()) : null;
    const buy = gear && !gear.short ? gear : pair && !pair.short ? pair.first : keyBuyPlan(this.s.graph, room, goals, who, this.parts.ways.avoiding());
    if (!buy || this.s.keysBought.has(buy.item.toLowerCase())) return false;
    const shops = [...this.s.graph.rooms.values()].filter((n) => n.sells?.some((sl) => sl.item.toLowerCase() === buy.item.toLowerCase() && sl.copper <= buy.copper)).map((n) => n.key);
    this.s.buyTrip = { goals: shops, item: buy.item, copper: buy.copper };
    this.s.leg = "buy";
    this.s.route = buy.toShop.steps;
    this.s.index = 0;
    this.s.note = `heading to buy a ${buy.item}`;
    return true;
  }

  /**
   * `SYS-platform-beta/nav-light-buy-on-way` (owner s596): a run the player chose "Buy a Light First" for buys the light the
   * way (or the loop's lap) wants for a search in a room too dark for it, before going on (`lightBuyPlan`), once a run.
   * Carried, it is lit just before that search (the step's `light <item>` retry).
   */
  headToLight(room: string, goals: readonly string[]): boolean {
    const who = this.s.who();
    if (!who.buyLight) return false;
    const lap = this.s.target.kind === "loop" ? this.s.target.steps : [];
    const buy = lightBuyPlan(this.s.graph, room, goals, who, this.parts.ways.avoiding(), lap);
    if (!buy || this.s.keysBought.has(buy.item.toLowerCase())) return false;
    const name = buy.item.toLowerCase();
    const shops = [...this.s.graph.rooms.values()].filter((n) => n.lights?.some((l) => l.item.toLowerCase() === name && l.copper <= buy.copper)).map((n) => n.key);
    this.s.buyTrip = { goals: shops, item: buy.item, copper: buy.copper };
    this.s.leg = "buy";
    this.s.route = buy.toShop.steps;
    this.s.index = 0;
    this.s.note = `heading to buy a ${buy.item}`;
    return true;
  }

  /** The next starter-kit item not yet put on or given up on (bots-starter-kit), or null. */
  private nextKit(): KitItem | null {
    return this.s.settings.kit.find((k) => !this.s.kitDone.has(k.item.toLowerCase()) && (!k.dark || this.s.darkNotice !== null)) ?? null;
  }

  /** What the kit still to buy costs, the item at hand first (SYS-platform-beta/bots-death-recovery). */
  private kitCost(): number {
    const carried = new Set(this.s.who().items?.map((i) => i.toLowerCase()));
    const weapon = this.s.settings.kit.find((k) => k.verb === "wield" && !this.s.kitDone.has(k.item.toLowerCase())); // one of them is enough
    return this.s.settings.kit.filter((k) => (k.verb !== "wield" || k === weapon) && (!k.dark || this.s.darkNotice !== null)
      && ![this.s.kitDone, this.s.kitTried, carried].some((x) => x.has(k.item.toLowerCase())))
      .reduce((sum, k) => sum + k.copper, 0);
  }

  /** A loop with a kit item to see to, no trip under way, and a purse not known to be short for it. */
  wantsKit(v: TravelView): boolean {
    return kitDue({
      free: this.s.target.kind === "loop" && !(this.s.buyTrip || this.s.bankTrip || this.s.trainTrip), next: !!this.nextKit(),
      kitPoor: this.s.kitPoor, copper: copperOf(v.purse),
    });
  }

  /**
   * SYS-platform-beta/bots-starter-kit: the next kit item. Carried: `wield` / `wear` it (true: the command went out). Not
   * carried: with the purse short, a withdrawal first (as for a training fee); else the walk to the nearest of its shop rooms,
   * where the buy leg buys it and the next update puts it on. Once tried, an item is never bought again this run.
   */
  kitStep(v: TravelView): boolean {
    const k = this.nextKit()!;
    const name = k.item.toLowerCase();
    const banks = this.s.target.kind === "loop" ? this.s.target.banks ?? [] : [];
    const step = kitStep({
      item: k.item, verb: k.verb, copper: k.copper, carried: !!this.s.who().items?.some((i) => i.toLowerCase() === name),
      tried: this.s.kitTried.has(name), have: copperOf(v.purse), bankable: banks.length > 0 && !this.s.bankEmpty,
    });
    switch (step.kind) {
      case "use":
        this.s.kitDone.add(name);
        // One weapon in hand is enough: the others in the kit are for when it can't be had (bots-death-recovery).
        if (k.verb === "wield") for (const o of this.s.settings.kit) if (o.verb === "wield") this.s.kitDone.add(o.item.toLowerCase());
        this.s.note = step.note;
        this.parts.lines.command(step.line, v);
        return true;
      case "done":
        this.s.kitDone.add(name);
        return false;
      case "bank":
        this.s.kitPoor = k.copper;
        return !this.parts.purse.headToBank(v, { copper: this.kitCost() - copperOf(v.purse), why: "kit" }); // one trip for all of it
      case "save":
        this.s.kitPoor = k.copper;
        this.s.note = step.note;
        return false;
      case "shop":
        break;
    }
    const r = this.parts.ways.planAround(v.room!, k.rooms);
    this.s.kitTried.add(name);
    if (!isRoute(r)) {
      this.s.kitDone.add(name);
      if (this.parts.ways.openSteps(v.room!, k.rooms) !== null) this.parts.ways.tripSkipped(`every way to a shop that sells a ${k.item} goes through deadly rooms, carrying on`);
      else this.s.note = `no shop you can reach sells a ${k.item}, carrying on`;
      return false;
    }
    this.s.kitPoor = null;
    this.s.buyTrip = { goals: k.rooms, item: k.item, copper: k.copper, kit: true };
    this.s.leg = "buy";
    this.s.route = r.steps;
    this.s.index = 0;
    this.s.note = `heading to buy a ${k.item}`;
    return false;
  }
}
