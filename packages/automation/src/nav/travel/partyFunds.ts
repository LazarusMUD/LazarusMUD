/** Travel runner: the members' toll coins and key items, asked for before the way that takes them. */

import { itemStopWhy, type FundItemShort } from "../../automation/partyFunds.js";
import { MAX_FUND_ITEMS } from "../../model/partySignal.js";
import { isRoute, keySales, stepKey, type RouteStep } from "../route.js";
import { stepKeyItems } from "../routeKeys.js";
import { stepExit, stepsToll } from "../stepCost.js";
import { fundOpen } from "../errandSteps.js";
import { AVOID_MS, copperOf } from "./limits.js";
import type { TravelView } from "./types.js";
import type { TravelState } from "./state.js";
import type { Parts } from "./parts.js";

export class PartyFunds {
  constructor(
    private readonly s: TravelState,
    private readonly parts: Pick<Parts, "lines" | "ways" | "purse">,
  ) {}

  /**
   * party-toll-funds: asks the members for their toll coins when a check is due, and plays the round out (wait for every
   * answer, a bank trip for short members, the leader's `give`s). True = this decision is spent.
   */
  fundStep(v: TravelView): boolean {
    const open = fundOpen({
      fundDue: this.s.fundDue, itemsDue: this.s.itemsDue, active: this.s.funds.active, tripBusy: !!(this.s.bankTrip || this.s.trainTrip || this.s.buyTrip),
      inLoopBank: !!(this.s.target.kind === "loop" && this.s.target.banks?.includes(v.room!)), fundDeposit: this.s.fundDeposit,
    });
    if (open) {
      this.s.fundTrip = open.trip;
      this.s.fundDeposit = false;
      this.s.fundDue = null;
      this.s.itemsDue = false;
      this.s.fundItems = this.s.fundTrip ? this.keyItemsOf(this.s.route.slice(this.s.index)) : this.partyItems();
      const sold = this.s.fundItems.items.filter((it) => this.s.graph.rooms.get(v.room!)?.sells?.some((sl) => sl.item.toLowerCase() === it.toLowerCase()));
      if (sold.length) this.s.shopsTried.add(v.room!);
      for (const t of this.s.funds.ask(v, this.fundTolls(), open.atBank, this.s.now(), this.s.fundItems.items, sold, this.s.fundItems.copper, open.deposit)) this.s.tell(t.to, t.signal);
    }
    if (!this.s.funds.active) return false;
    const step = this.s.funds.step(v, this.fundBill(), this.s.now());
    if (step.kind === "stop") {
      this.parts.lines.stop(step.why);
      return true;
    }
    this.s.note = step.note;
    switch (step.kind) {
      case "wait":
        return true;
      case "done":
        this.s.shopsTried.clear();
        return false;
      case "line":
        this.parts.lines.command(step.line, v);
        return true;
      case "tell":
        for (const t of step.tells) this.s.tell(t.to, t.signal);
        return true;
      case "give":
        for (const line of step.lines.slice(0, -1)) this.parts.lines.sendLine(line);
        this.parts.lines.command(step.lines.at(-1)!, v);
        return true;
      case "bank": {
        // A trip's tolls come before any bank it can reach: the leader settles here.
        if (this.s.fundTrip) {
          this.s.funds.noBank();
          return this.fundStep(v);
        }
        const own = Math.max(0, Math.max(this.parts.purse.floatCopper(), this.partyTolls()) - copperOf(v.purse));
        // A bank trip already under way asks again when it gets there.
        if (!this.s.bankTrip && this.s.target.kind === "loop" && this.s.target.banks?.length) this.parts.purse.headToBank(v, { copper: own, why: "party" });
        if (this.s.bankTrip) {
          this.s.funds.end();
          return true;
        }
        this.s.funds.noBank();
        return this.fundStep(v);
      }
      case "shop": {
        // party-key-items: a shop that sells what the members lack, not asked in yet; a trip under way asks again after.
        this.s.funds.end();
        if (this.s.fundTrip) return this.tripRound(v, step.shorts);
        if (this.s.bankTrip || this.s.trainTrip || this.s.buyTrip) {
          this.s.itemsDue = true;
          return true;
        }
        const sales = keySales(this.s.graph);
        const shops = [...new Set(step.items.flatMap((it) => sales.get(it.toLowerCase())?.rooms ?? []))].filter((room) => !this.s.shopsTried.has(room));
        const r = shops.length ? this.parts.ways.planAround(v.room!, shops) : null;
        if (!r || !isRoute(r)) {
          this.parts.lines.stop(itemStopWhy(step.shorts, this.parts.ways.openSteps(v.room!, shops) !== null ? ". Every way to a shop that sells one goes through deadly rooms" : ". No shop you can reach sells one"));
          return true;
        }
        this.s.buyTrip = { goals: shops, item: step.items[0], copper: 0, party: true };
        this.s.leg = "buy";
        this.s.route = r.steps;
        this.s.index = 0;
        this.s.note = `heading to a shop: ${step.shorts.map((x) => x.name).join(", ")} must buy ${step.items.join(", ")}`;
        return true;
      }
    }
  }

  /**
   * party-key-items: the key items and tickets each member carries through the way to the loop (off it) and one lap, the
   * ones the leader itself goes through (`stepKeyItems`), and their prices at the dearest shop, in copper.
   */
  private partyItems(): { items: string[]; copper: number } {
    const ahead = this.s.leg === "loop" ? [] : this.s.route.slice(this.s.index);
    const lap = this.s.target.kind === "loop" ? this.s.target.steps : [];
    return this.keyItemsOf([...ahead, ...lap]);
  }

  /** The key items and tickets `steps` take (`stepKeyItems`, a one-use one once a pass), and their prices at the dearest shop. */
  private keyItemsOf(steps: readonly RouteStep[]): { items: string[]; copper: number } {
    const items = stepKeyItems(this.s.graph, steps, this.s.who()).slice(0, MAX_FUND_ITEMS);
    const sales = keySales(this.s.graph);
    return { items, copper: items.reduce((n, it) => n + (sales.get(it.toLowerCase())?.copper ?? 0), 0) };
  }

  /** The open round's tolls per member: the rest of a trip's, or the way to the loop and a lap (`partyTolls`). */
  private fundTolls(): number {
    return this.s.fundTrip ? stepsToll(this.s.graph, this.s.route.slice(this.s.index)) : this.partyTolls();
  }

  /**
   * What the leader keeps back for itself in a round: the tolls and its key items' prices (party-key-items: a member short
   * of coins for its key is covered as for a toll; members price their own, `FundRequest`).
   */
  private fundBill(): number {
    return this.fundTolls() + this.s.fundItems.copper;
  }

  /**
   * A trip off the loop setting out across a toll or a key exit, not yet asked about: ask the members for its tolls and key
   * items before the first step (SYS-platform-beta/party-key-items-trips).
   */
  tripFunds(v: TravelView): boolean {
    const trip = this.s.bankTrip ?? this.s.trainTrip ?? this.s.buyTrip;
    if (!trip || this.s.tripAsked === trip || this.s.funds.active || this.s.index >= this.s.route.length) return false;
    this.s.tripAsked = trip;
    const ahead = this.s.route.slice(this.s.index);
    if (stepsToll(this.s.graph, ahead) <= 0 && !this.keyItemsOf(ahead).items.length) return false;
    this.s.fundDue = "trip";
    return this.fundStep(v);
  }

  /**
   * party-key-items-trips: members lack a key item the trip's way takes and this room doesn't sell it. The trip walks round
   * those key exits (avoided as a refused step is, `avoidStep`) and asks again for the new way. With no way round it walks to
   * the nearest shop selling what they lack, not asked in yet (`shopFirst`, SYS-platform-beta/party-key-items-trip-shop-detour);
   * with none, it stops.
   */
  private tripRound(v: TravelView, shorts: readonly FundItemShort[]): boolean {
    const trip = this.s.bankTrip ?? this.s.trainTrip ?? this.s.buyTrip;
    const lacking = new Set(shorts.flatMap((x) => x.items.map((it) => it.toLowerCase())));
    const gated = this.s.route.slice(this.s.index).filter((st) => {
      const gate = stepExit(this.s.graph, st)?.gate;
      return gate?.k === "key" && lacking.has(gate.item.toLowerCase());
    });
    for (const st of gated) this.s.avoidExits.set(stepKey(st), this.s.now() + AVOID_MS);
    const r = trip && gated.length ? this.parts.ways.planAround(v.room!, trip.goals) : null;
    if (!r || !isRoute(r)) return this.tripShop(v, shorts, lacking, gated.map(stepKey));
    this.s.route = r.steps;
    this.s.index = 0;
    this.s.tripAsked = null;
    this.s.note = `walking around: ${shorts.map((x) => x.name).join(", ")} without ${[...lacking].join(", ")}`;
    return true;
  }

  /** `tripRound` with no way round: the nearest shop selling what the members lack (not asked in yet), else the stop. */
  private tripShop(v: TravelView, shorts: readonly FundItemShort[], lacking: ReadonlySet<string>, exits: readonly string[]): boolean {
    const sales = keySales(this.s.graph);
    const shops = [...new Set([...lacking].flatMap((it) => sales.get(it)?.rooms ?? []))].filter((room) => !this.s.shopsTried.has(room));
    const r = shops.length ? this.parts.ways.planAround(v.room!, shops) : null;
    if (!r || !isRoute(r)) {
      const trip = this.s.bankTrip ?? this.s.trainTrip ?? this.s.buyTrip;
      this.parts.lines.stop(itemStopWhy(shorts, trip && this.parts.ways.openSteps(v.room!, trip.goals) !== null ? ", and every way around it goes through deadly rooms"
        : this.parts.ways.openSteps(v.room!, shops) !== null ? ", and every way to a shop that sells one goes through deadly rooms" : ", and the trip has no way around it"));
      return true;
    }
    const note = `heading to a shop first: ${shorts.map((x) => x.name).join(", ")} must buy ${[...lacking].join(", ")}`;
    this.s.shopFirst = { goals: shops, exits, note };
    this.s.leg = "shop";
    this.s.route = r.steps;
    this.s.index = 0;
    this.s.note = note;
    return true;
  }

  /** The copper each party member pays in tolls from here through one lap: the way to the loop (off it) and a lap. */
  private partyTolls(): number {
    const ahead = this.s.leg === "loop" ? 0 : stepsToll(this.s.graph, this.s.route.slice(this.s.index));
    return ahead + this.parts.purse.lapTolls();
  }
}
