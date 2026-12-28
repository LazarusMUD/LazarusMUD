/** Travel runner: the plan for the current goal, the lap's route, a re-plan after a surprise, and setting out. */

import { planRoute, isRoute, keySales, stepKey, lapStepRefused, lapTraveller, type RouteStep } from "../route.js";
import { lapShut, openerPlan } from "../routeLevers.js";
import { lapKeyMissing } from "../routeKeys.js";
import { keyStopLine, unsoldKeyNeeded } from "../keyDetour.js";
import { crowdedStop, MAX_REPLANS, DEADLY_WAY_STOP, DEADLY_LAP_STOP } from "./limits.js";
import type { Leg } from "./types.js";
import type { TravelState } from "./state.js";
import type { Parts } from "./parts.js";

export class Planner {
  constructor(
    private readonly s: TravelState,
    private readonly parts: Pick<Parts, "lines" | "ways" | "flight" | "shops" | "keys" | "light">,
  ) {}

  /** Re-plans from `room` after a surprise, up to MAX_REPLANS in a row; a refused step's exit is avoided. */
  surprise(room: string, why: string, refusedStep?: RouteStep): boolean {
    if (++this.s.replans > MAX_REPLANS) {
      this.parts.lines.stop(`Stopped: ${why}.`);
      return false;
    }
    this.s.trap = null;
    if (refusedStep) this.parts.ways.avoidStep(refusedStep);
    // A back-off goes on backing off: re-planning to the destination left s259's character in the river after a shut
    // portal (1:288, `SYS-platform-beta/nav-retreat-refused-exit`).
    if (this.s.leg === "retreat") return this.parts.flight.reRetreat(room);
    return this.plan(room);
  }

  /** A route from `room` for the current goal: the destination, or the loop (its nearest room, then round). */
  plan(room: string): boolean {
    // A trip (key, shop, buy, trade, bank, trainer) leaves the lap here; a lap buy has its own way back (`buyTrip.lap`).
    if (this.s.keyTrip || this.s.shopFirst || (this.s.buyTrip && !this.s.buyTrip.lap) || this.s.tradeTrip || this.s.bankTrip || this.s.trainTrip) this.parts.ways.keepLapPlace(room);
    this.s.index = 0;
    if (this.s.keyTrip) {
      if (this.s.keyTrip.room === room) {
        this.s.leg = "key";
        this.s.route = [];
        return true;
      }
      return this.travelTo(room, [this.s.keyTrip.room], "key");
    }
    if (this.s.shopFirst) {
      if (this.s.shopFirst.goals.includes(room)) {
        this.s.leg = "shop";
        this.s.route = [];
        return true;
      }
      return this.travelTo(room, this.s.shopFirst.goals, "shop");
    }
    if (this.s.buyTrip) {
      if (this.s.buyTrip.goals.includes(room)) {
        this.s.leg = "buy";
        this.s.route = [];
        return true;
      }
      return this.travelTo(room, this.s.buyTrip.goals, "buy");
    }
    if (this.s.tradeTrip) {
      if (this.s.tradeTrip.goals.includes(room)) {
        this.s.leg = "trade";
        this.s.route = [];
        return true;
      }
      return this.travelTo(room, this.s.tradeTrip.goals, "trade");
    }
    if (this.s.bankTrip) {
      if (this.s.bankTrip.goals.includes(room)) {
        this.s.leg = "bank";
        this.s.route = [];
        return true;
      }
      return this.travelTo(room, this.s.bankTrip.goals, "bank");
    }
    if (this.s.trainTrip) {
      if (this.s.trainTrip.goals.includes(room)) {
        this.s.leg = "train";
        this.s.route = [];
        return true;
      }
      return this.travelTo(room, this.s.trainTrip.goals, "train");
    }
    if (this.s.safeStop) return this.parts.light.planSafeStop(room);
    if (this.s.target.kind === "loop") {
      const steps = this.s.target.steps;
      // nav-lap-door-odds-before-fetch: a lap no errand ever opens is refused before the first one (the Castle at Strength 55
      // fetched four keys, then stood at a door it could not bash).
      const shut = this.s.lapFrom === null ? lapShut(this.s.graph, steps, this.s.who()) : null;
      if (shut) {
        this.parts.lines.stop(`Stopped: no way around a step of the loop (${shut}).`);
        return false;
      }
      const place = this.s.lapPlace;
      if (place && !this.s.rejoinAt && this.s.lapFrom !== null) {
        this.s.rejoinAt = place;
        // No way back (the step's room shut meanwhile): a whole lap from here, as before.
        if (room !== place.from) {
          if (this.parts.ways.withYes([place.from], () => isRoute(this.parts.ways.planAround(room, [place.from])))) return this.travelTo(room, [place.from], "approach");
          this.s.rejoinAt = null;
        }
      }
      this.s.lapPlace = null;
      const back = this.s.rejoinAt;
      this.s.rejoinAt = null;
      this.s.partLap = false;
      if (back && back.from === room && this.s.lapFrom !== null) {
        // Rejoining after a lap's key buy: the rest of this lap, from the step that wanted the item.
        const turned = [...steps.slice(this.s.lapFrom), ...steps.slice(0, this.s.lapFrom)];
        const at = turned.findIndex((s) => stepKey(s) === stepKey(back));
        const rest = at >= 0 ? this.lapRoute(turned.slice(at)) : "";
        if (typeof rest !== "string") {
          this.s.leg = "loop";
          this.s.route = rest;
          this.s.partLap = true;
          return true;
        }
      }
      const loopIdx = steps.findIndex((s) => s.from === room);
      if (loopIdx >= 0) {
        this.s.lapFrom = loopIdx;
        const turned = [...this.s.target.steps.slice(loopIdx), ...this.s.target.steps.slice(0, loopIdx)];
        let why = "";
        const walks = () => {
          const lap = this.lapRoute(turned);
          if (typeof lap === "string") {
            why ||= lap;
            return false;
          }
          this.s.leg = "loop";
          this.s.route = lap;
          if (!this.s.letIn) this.s.fledInto.clear();
          return true;
        };
        const errand = () => this.parts.shops.headToShopForLap(room, turned) || this.parts.keys.headToKeyForLap(room, turned) || this.parts.shops.headToShopAhead(room);
        if (this.parts.ways.withYes([], () => walks() || errand())) return true;
        const open = this.parts.ways.onlyDeadly(() => typeof this.lapRoute(turned) !== "string");
        if (open) this.parts.lines.stop(why.startsWith("a toll") ? `Stopped: the loop needs ${why}, and every way to a bank goes through deadly rooms.` : DEADLY_LAP_STOP);
        else if (why.startsWith("needs ") && this.parts.ways.onlyDeadly(() => this.parts.ways.would(errand))) this.parts.lines.stop(`Stopped: a step of the loop ${why}, and every way to get it goes through deadly rooms.`);
        else this.parts.lines.stop(`Stopped: no way around a step of the loop (${why}).`);
        return false;
      }
      if (this.parts.ways.withYes([], () => this.parts.shops.headToShopAhead(room))) return true;
      return this.travelTo(room, this.parts.ways.approachGoals(), "approach");
    }
    if (this.s.target.goals.includes(room)) {
      this.parts.lines.stop(`Done: you're at ${this.s.target.name}.`);
      return false;
    }
    return this.travelTo(room, this.s.target.goals, "approach");
  }

  /**
   * The lap with each step this character can't take (a level-capped exit, `SYS-platform-beta/nav-loop-level-cap`) or
   * one the game refused (`avoidExits`) replaced by a way round to the step's next room; why not, when there is none.
   */
  private lapRoute(steps: readonly RouteStep[]): RouteStep[] | string {
    const avoid = this.parts.ways.avoiding();
    // A toll the purse can't pay yet is no block while a bank is in reach: the top-up comes first (`wantsTopUp`).
    const banks = this.s.target.kind === "loop" ? this.s.target.banks ?? [] : [];
    const who = steps[0] ? lapTraveller(this.s.graph, steps[0].from, banks, this.s.who(), avoid.shut && { shut: avoid.shut }) : this.s.who();
    const out: RouteStep[] = [];
    for (const s of steps) {
      if (!avoid.avoidExits?.has(stepKey(s)) && !lapStepRefused(this.s.graph, s, who)) {
        out.push(s);
        continue;
      }
      // A step through a remote lock (nav-remote-openers-loops): its opener worked on the way, each lap, as a trip does.
      const plain = planRoute(this.s.graph, s.from, [s.to], who, avoid);
      const r = isRoute(plain) ? plain : openerPlan(this.s.graph, s.from, [s.to], who, avoid) ?? plain;
      if (!isRoute(r)) return r.why;
      out.push(...r.steps);
    }
    return out;
  }

  /** No way on but through a refused timed exit: wait for it to open rather than stop (nav-timed-portal-wait). */
  private waitForShut(room: string, goals: readonly string[], leg: Leg): boolean {
    if (this.s.timedShut.size === 0) return false;
    const opts = this.parts.ways.avoiding();
    const shut = [...this.s.timedShut.entries()];
    const through = planRoute(this.s.graph, room, goals, this.s.who(), { ...opts, avoidExits: new Set([...(opts.avoidExits ?? [])].filter((k) => !this.s.timedShut.has(k))) });
    if (!isRoute(through) || shut.length === 0) return false;
    const used = shut.filter(([k]) => through.steps.some((s) => stepKey(s) === k));
    const [, w] = (used.length ? used : shut).reduce((a, b) => (b[1].until > a[1].until ? b : a));
    this.s.timedWait = { ...w };
    this.s.leg = leg;
    this.s.route = [];
    this.s.index = 0;
    return true;
  }

  /** Sets the way to `goals`, or what must come first (a light, a refused timed exit's wait, a key or gear); false = nothing found, nothing changed. */
  private setOut(room: string, goals: readonly string[], leg: Leg): boolean {
    if (leg === "approach" && this.parts.shops.headToLight(room, goals)) return true;
    const r = this.parts.ways.planAround(room, goals);
    if (isRoute(r)) {
      this.s.leg = leg;
      this.s.route = r.steps;
      return true;
    }
    if (this.waitForShut(room, goals, leg)) return true;
    // A way only a monster here holds up (`crowdedWay`) stops the run before a key is bought; with deadly rooms shut, the key comes first.
    if (leg !== "approach" || (!this.parts.ways.shutRooms() && this.parts.ways.crowdedWay(room, goals))) return false;
    return this.parts.shops.headToShop(room, goals) || this.parts.keys.headToKey(room, goals);
  }

  travelTo(room: string, goals: readonly string[], leg: Leg): boolean {
    if (this.parts.ways.withYes(goals, () => this.setOut(room, goals, leg))) return true;
    // The yes counts here too: a monster that holds up the way the player agreed to is the reason, not "no route".
    let crowded: string | undefined;
    if (this.parts.ways.withYes(goals, () => (crowded = this.parts.ways.crowdedWay(room, goals)) !== undefined) && crowded) {
      this.parts.lines.stop(crowdedStop(crowded));
      return false;
    }
    // A key fetch or a buy that only a deadly way allows counts too: "you haven't seen one" would be untrue.
    if (this.parts.ways.onlyDeadly(() => this.parts.ways.crowdedWay(room, goals) !== undefined || this.parts.ways.would(() => this.setOut(room, goals, leg)))) {
      this.parts.lines.stop(DEADLY_WAY_STOP);
      return false;
    }
    const r = this.parts.ways.planAround(room, goals);
    // With the deadly rooms shut a need behind them reads as "no way to walk there": the reason without them says what is missing.
    const open = this.s.letIn || !this.parts.ways.shutRooms() ? r : this.parts.ways.lettingIn("all", () => this.parts.ways.planAround(room, goals));
    const why = !isRoute(open) ? open.why : isRoute(r) ? "" : r.why;
    // travel-key-detour: a key no shop sells and no fetch can get: say which key the door needs.
    const key = unsoldKeyNeeded(this.s.graph, why, keySales(this.s.graph));
    this.parts.lines.stop(key && (leg === "approach" || leg === "key") ? keyStopLine(key, this.s.keySources().mode) : `Stopped: no route (${why}).`);
    return false;
  }

  advance(room: string): void {
    this.s.index++;
    this.s.trap = null;
    if (this.s.index < this.s.route.length) return;
    if (this.s.leg === "retreat" || this.s.leg === "train" || this.s.leg === "bank" || this.s.leg === "buy" || this.s.leg === "rejoin" || this.s.leg === "key" || this.s.leg === "shop" || this.s.leg === "trade" || this.s.leg === "safe") return; // there: rest heals, or `train` / `deposit` / `buy` is sent; then re-plans
    if (this.s.leg === "approach") {
      this.plan(room);
      return;
    }
    // A lap of the loop is done.
    // party-coin-split-live-check (owner s361): the last lap's coins are split like every other lap's, then the run stops.
    if (this.s.settings.laps > 0 && this.s.lap >= this.s.settings.laps) {
      this.s.lapDone = true;
      this.s.finishing = true;
      return;
    }
    this.s.lap++;
    this.s.jumpMisses = 0;
    this.s.index = 0;
    // A stretch behind a boss room's lever, walked this lap because the room was clear (`travel.ts` walk): the next lap asks again.
    const detour = new Set(this.s.route.flatMap((s) => s.behind ?? []));
    if (detour.size) this.s.route = this.s.route.filter((s) => !detour.has(s));
    this.s.lapDone = true;
    this.s.emptyLap = !this.s.lapSawMonster && !this.s.lapUnseen;
    this.s.lapSawMonster = false;
    this.s.lapUnseen = false;
    this.s.fundDue = "lap";
    // A key item the lap took (a one-use room ticket) is gone: plan the next lap now, so it goes round or buys another
    // before it starts (key-item-auto-buy-loops), not at the refused exit.
    // The rest of a lap (after a lap's key buy) is not a lap: the next one is planned whole.
    if (this.s.partLap || lapKeyMissing(this.s.graph, this.s.route, this.s.who())) this.plan(room);
  }
}
