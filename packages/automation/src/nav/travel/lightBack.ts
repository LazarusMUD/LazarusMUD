/** Travel runner: a loop's light, lost and got back (SYS-platform-beta/loop-replaces-its-light; the choice is `../lightBack.ts`). */

import { isRoute } from "../route.js";
import { LIGHTS_BOUGHT, lightBackStep, type LightOffer } from "../lightBack.js";
import type { LightRuleState } from "../../automation/buffs.js";
import { copperOf } from "./limits.js";
import type { TravelView } from "./types.js";
import type { TravelState } from "./state.js";
import type { Parts } from "./parts.js";

export class LightBack {
  constructor(
    private readonly s: TravelState,
    private readonly parts: Pick<Parts, "lines" | "ways" | "planner" | "purse" | "shops">,
  ) {}

  /** The light carried now: remembered, and whatever the lack of one began is over. False = the run stopped. */
  carried(v: TravelView): boolean {
    const lamp = this.s.who().lamp?.item;
    if (!lamp) return true;
    this.s.light = { had: lamp, need: false, buy: null, dry: new Set(), banked: false };
    if (!this.s.safeStop) return true;
    this.s.safeStop = null;
    return this.parts.planner.plan(v.room!);
  }

  /**
   * Whether the loop is out to get a light back. It begins in a dark room of the lap, with no light carried that once was, no spell of
   * its own to come (`own`) and no wait on for a member's light; it lasts until a light is carried or the light spell is up.
   */
  needed(v: TravelView, d: { rule: LightRuleState | null; cast: unknown; restDue: boolean; partyWait: boolean }): boolean {
    const { light, target } = this.s;
    if (d.rule?.up && !this.s.safeStop) light.need = false;
    if (light.need) return true;
    if (target.kind !== "loop" || v.roomDark !== true || v.carriedSeen === 0 || light.had === null || this.s.who().lamp || d.partyWait) return false;
    if (this.onTrip() || !target.steps.some((st) => st.from === v.room)) return false;
    if (d.rule && (d.rule.up || d.cast || !d.rule.manaShort || d.restDue)) return false;
    return (light.need = true);
  }

  private onTrip(): boolean {
    return !!(this.s.tradeTrip || this.s.bankTrip || this.s.trainTrip || this.s.buyTrip || this.s.shopFirst || this.s.keyTrip);
  }

  /** The errand: sets out for the shop, the bank or the safe place to stop in. False = the run stopped. */
  step(v: TravelView): boolean {
    const { light } = this.s;
    if (!light.need || this.s.safeStop || this.onTrip()) return true;
    for (;;) {
      const next = lightBackStep({
        offers: this.offers(v), copper: copperOf(v.purse), float: this.parts.purse.floatCopper(), bank: !light.banked && !this.s.bankEmpty, dry: light.dry.size > 0,
      });
      if (next.kind === "stop") return this.stopSafe(v.room!, next.why);
      if (next.kind === "buy") {
        light.buy = { item: next.item, want: next.want };
        if (this.parts.shops.wayToShop(v.room!, this.shops(next.item, copperOf(v.purse)), `heading to buy a ${next.item}`)) return true;
        return this.stopSafe(v.room!, "Stopped: no light left, and no shop you can reach sells one.");
      }
      light.banked = true;
      if (!this.parts.purse.headToBank(v, { copper: next.copper, why: "light" })) return false;
      if (this.onTrip()) return true; // no way to a bank: what the purse can pay for, next round
    }
  }

  /** Back from the shop's counter with none: it had none to sell, if the purse and the load allowed one. */
  shopDone(v: TravelView): void {
    const { light } = this.s;
    if (light.need && light.buy && !this.s.who().lamp && this.shops(light.buy.item, copperOf(v.purse)).includes(v.room!)) light.dry.add(v.room!);
    light.buy = null;
  }

  /** Every light the shops sell: the player's Restock To ones, the one it had, then the cheapest first. */
  private offers(v: TravelView): LightOffer[] {
    const price = new Map<string, number>();
    for (const n of this.s.graph.rooms.values())
      for (const l of n.lights ?? []) {
        const item = l.item.toLowerCase();
        if (this.sold(n.key, item)) price.set(item, Math.min(price.get(item) ?? Infinity, l.copper));
      }
    const { restockTo, limits } = this.s.loot;
    const restock = (item: string) => restockTo?.get(item) ?? 0;
    const rank = (item: string) => (restock(item) > 0 ? 0 : item === this.s.light.had?.toLowerCase() ? 1 : 2);
    return [...price].sort((a, b) => rank(a[0]) - rank(b[0]) || a[1] - b[1]).map(([item, copper]) => {
      const want = Math.min(restock(item) || LIGHTS_BOUGHT, limits?.get(item) ?? Infinity);
      const goals = this.shops(item, copper);
      const way = isRoute(this.parts.ways.planAround(v.room!, goals)) ? "open" : this.parts.ways.openSteps(v.room!, goals) !== null ? "deadly" : "none";
      return { item, copper, want, fits: want > (v.carried.get(item) ?? 0) && this.parts.shops.lightFits(v, item), way };
    });
  }

  /** The shops that sell `item` for `copper` or less, the ones that had none this time left out. */
  private shops(item: string, copper: number): string[] {
    return [...this.s.graph.rooms.values()].filter((n) => this.sold(n.key, item) && n.lights?.some((l) => l.item.toLowerCase() === item && l.copper <= copper)).map((n) => n.key);
  }

  private sold(room: string, item: string): boolean {
    return !this.s.light.dry.has(room) && !this.s.graph.rooms.get(room)?.trades?.some((t) => t.item.toLowerCase() === item && t.never);
  }

  /** Nothing brings a light back: the run stops, in the nearest shop or bank a safe way leads to, else where it stands. */
  private stopSafe(room: string, why: string): boolean {
    const banks = this.s.target.kind === "loop" ? this.s.target.banks ?? [] : [];
    this.s.safeStop = { goals: [...new Set([...[...this.s.graph.rooms.values()].filter((n) => n.trades?.length).map((n) => n.key), ...banks])], why };
    return this.parts.planner.plan(room);
  }

  /** `Planner.plan` for the walk to the safe place; there, or with no way to one, the run stops and says why. */
  planSafeStop(room: string): boolean {
    const { goals, why } = this.s.safeStop!;
    const r = goals.includes(room) ? null : this.parts.ways.planAround(room, goals);
    if (!r || !isRoute(r)) {
      this.parts.lines.stop(why);
      return false;
    }
    this.s.leg = "safe";
    this.s.route = r.steps;
    this.s.note = SAFE_STOP_NOTE;
    return true;
  }
}

export const SAFE_STOP_NOTE = "no light left, heading somewhere safe to stop";
