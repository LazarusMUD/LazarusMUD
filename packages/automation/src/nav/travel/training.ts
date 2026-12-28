/** Travel runner: the trainer trips, the stat training and a member's request for a trainer. */

import type { ReasonWords } from "../../automation/reasons.js";
import { trainAfterLevels } from "../../automation/profile.js";
import { planRoute, isRoute, type Route } from "../route.js";
import { stepsToll } from "../stepCost.js";
import { trainingDue, tripWay } from "../errands.js";
import { planStats, statPlanContext } from "../stats.js";
import { STATS_RETRY_MS, STATS_WAIT_MAX_MS, ERRAND_WAIT_MS, MAX_TRIES, copperOf } from "./limits.js";
import { trainView, type TravelSettings, type TravelView } from "./types.js";
import type { TravelState } from "./state.js";
import type { Parts } from "./parts.js";

export class Training {
  constructor(
    private readonly s: TravelState,
    private readonly parts: Pick<Parts, "lines" | "ways" | "planner" | "purse" | "shops" | "keys">,
  ) {}

  /** A loop with `trainOnLevel`, the experience in and no trip under way. */
  wantsTraining(v: TravelView): boolean {
    const d = this.due(v, this.s.poorFor);
    if (d.reset) this.s.trainRun = false;
    return d.due;
  }

  /**
   * `ERRAND_WAIT_MS` of fights with an errand due and no turn for the errands. Once on, the turn lasts until they have been gone
   * through (`decide`), so a pickup that clears the floor still ends in one: that is what lets the next pile be taken.
   */
  overdue(v: TravelView, crowd: boolean): boolean {
    if (this.s.errandTurn) return true;
    if (!this.errandDue(v, crowd)) {
      this.s.errandWait = null;
      return false;
    }
    this.s.errandWait ??= this.s.now();
    this.s.errandTurn = this.s.now() - this.s.errandWait >= ERRAND_WAIT_MS;
    return this.s.errandTurn;
  }

  /**
   * SYS-platform-beta/loop-errands-starve-never-clear: what a loop would do here if the room were clear, by the player's own settings:
   * a trip under way, a level to train (a purse too short counts: coins may lie here), a pickup (none beside a crowd), Bank At,
   * Sell Over or Restock To, a starter kit item, or a member's ask (party-member-asks-starve-never-clear). Cheapest first: the
   * shop check reads the map.
   */
  private errandDue(v: TravelView, crowd: boolean): boolean {
    if (this.s.target.kind !== "loop") return false;
    return this.onTrip() || this.due(v, null).due || this.memberAsks(v) || (!crowd && this.s.tries.coins < MAX_TRIES && this.lootHere(v).commands.length > 0)
      || this.parts.purse.wantsBank(v) || this.parts.shops.wantsKit(v) || this.parts.shops.wantsTrade({ ...v, inCombat: false });
  }

  /**
   * SYS-platform-beta/party-member-asks-starve-never-clear: a member waits for a trainer trip (none is taken in with Party Training
   * off), or for its bank answer: the trip, or the refusal that Bank Requests per Hour or a loop without a bank gives.
   */
  private memberAsks(v: TravelView): boolean {
    const now = this.s.now();
    const tv = trainView(v);
    this.s.host.observe(this.s.settings, tv, now);
    return this.s.host.peek(tv) !== null || this.s.drops.bankHost.waiting(v, now);
  }

  /** A trip off the loop is under way: to a trainer, a bank or a shop. */
  onTrip(): boolean {
    return !!(this.s.trainTrip || this.s.bankTrip || this.s.tradeTrip || this.s.buyTrip);
  }

  /** The pickups this room offers, by the Loot list, Pickup Limit and the coins left on the floor. */
  lootHere(v: TravelView): ReturnType<TravelState["pickups"]["plan"]> {
    return this.s.pickups.plan(v, this.s.loot, this.s.settings.pickupLimit, new Set(this.s.settings.leaveCoins), this.parts.keys.keyKeep());
  }

  /**
   * Why a level that is in isn't trained, and why the points stay after a stat train (automation-silent-feature-sweep). Each ends
   * with its cause: a trip, a level, the fee in the purse, the setting off, other goals.
   */
  waits(v: TravelView): (ReasonWords | null)[] {
    const goals = this.s.settings.statGoals;
    const stats = this.s.statSkip && this.s.statSkip.goals === JSON.stringify(goals) && goals.length > 0 ? { text: this.s.statSkip.text } : null;
    if (this.onTrip() || !this.due(v, null, -1).due) return [stats];
    const poor = this.s.poorFor?.level === v.level && copperOf(v.purse) < this.s.poorFor.cost;
    const why = this.s.noTrainer === v.level ? this.s.trainSkip : poor ? { text: "can't afford training" } : null;
    return [stats, why];
  }

  private due(v: TravelView, poorFor: TravelState["poorFor"], noTrainer = this.s.noTrainer): ReturnType<typeof trainingDue> {
    return trainingDue({
      loopTrains: this.s.target.kind === "loop" && this.s.settings.trainOnLevel && !!this.s.target.trainers, trainCap: this.s.settings.trainCap,
      level: v.level, xpNeeded: v.xpNeeded, banked: v.banked, after: trainAfterLevels(this.s.settings.trainAfter, v.levelBank),
      trainTrip: !!this.s.trainTrip, trainRun: this.s.trainRun, noTrainer, poorFor, copper: copperOf(v.purse),
    });
  }

  /**
   * Sets out with the next member's request for a trainer for its class and level (party-level-trip). No trainer reachable:
   * the request is dropped and the loop carries on. The member pays, so the purse isn't checked (false = stopped).
   */
  headToMember(v: TravelView): boolean {
    const trip = this.s.host.begin()!;
    const goals = this.s.target.kind === "loop" ? this.s.target.trainers?.(trip.level, trip.className) ?? [] : [];
    const costOf = (room: string) => (this.s.target.kind === "loop" && this.s.target.trainCost ? this.s.target.trainCost(trip.level, room) : 0);
    const tiers = [...new Set(goals.map(costOf))].sort((a, b) => a - b);
    // As the own trip does: the cheapest tier reached round every learned danger room first, else the cheapest at all.
    const cheapest = (plan: (gs: readonly string[]) => ReturnType<typeof planRoute>) => {
      for (const fee of tiers) {
        const found = plan(goals.filter((g) => costOf(g) === fee));
        if (isRoute(found)) return found;
      }
      return null;
    };
    let r = this.s.danger.rooms.size > 0 ? cheapest((gs) => this.parts.ways.planSafe(v.room!, gs)) : null;
    if (r) this.s.dangerAhead = null;
    else r = cheapest((gs) => this.parts.ways.planAround(v.room!, gs));
    if (!r || !isRoute(r)) {
      this.s.host.drop();
      if (this.parts.ways.openSteps(v.room!, goals) !== null) this.parts.ways.tripSkipped(`every way to a trainer for ${trip.name}'s level goes through deadly rooms, carrying on`);
      else this.s.note = `no trainer for ${trip.name}'s level, carrying on`;
      return false; // the note shows for this update; the loop goes on with the next
    }
    this.s.trainTrip = { goals, level: v.level, member: trip.name };
    this.s.leg = "train";
    this.s.route = r.steps;
    this.s.index = 0;
    this.s.note = `taking ${trip.name} to the trainer`;
    return true;
  }

  /** Sets out for the nearest trainer for this level; with none reachable, carries on with the loop (false = stopped). */
  headToTrainer(v: TravelView): boolean {
    const goals = this.s.target.kind === "loop" ? this.s.target.trainers?.(v.level) ?? [] : [];
    // The cheapest trainer it can reach, then the nearest of those: a 9999-markup trainer next door charges 17 times the
    // class trainer's fee (nav-stat-goal-no-trainer-trip: 50490c at L10 against 3000c).
    const costOf = (room: string) => (this.s.target.kind === "loop" && this.s.target.trainCost ? this.s.target.trainCost(v.level, room) : 0);
    const tiers = [...new Set(goals.map(costOf))].sort((a, b) => a - b);
    // A trainer reached round every learned danger room beats a cheaper one past "where you died" (SYS-platform-beta/
    // nav-trainer-trip-spawn-danger: lvpal's cheapest Paladin trainer, 12:2249, lay past the Deep Dark Pit hydra). Danger
    // stays learned, never looked up from the spawn table (owner 2026-11-04, ADR-0021). With no safe one, the cheapest.
    const cheapest = (plan: (gs: readonly string[]) => ReturnType<typeof planRoute>) => {
      for (const fee of tiers) {
        const found = plan(goals.filter((g) => costOf(g) === fee));
        if (isRoute(found)) return found;
      }
      return null;
    };
    let r = this.s.danger.rooms.size > 0 ? cheapest((gs) => this.parts.ways.planSafe(v.room!, gs)) : null;
    if (r) this.s.dangerAhead = null;
    else r = cheapest((gs) => this.parts.ways.planAround(v.room!, gs));
    // trip-key-buy: no way to any trainer, but a key item a shop sells opens one (the cheapest fee tier it opens first).
    const sets = tiers.map((fee) => goals.filter((g) => costOf(g) === fee));
    const key = r && isRoute(r) ? null : this.parts.shops.tripKey(v, sets, this.parts.ways.planAround(v.room!, goals));
    const way = key ? tripWay({ place: "trainer", steps: null, within: 0, open: () => this.parts.purse.tripOpenSteps(v, goals, sets), ...key.way }) : { kind: "go" as const };
    if (way.kind === "skip") {
      this.s.noTrainer = v.level;
      this.s.trainSkip = { text: way.why, short: way.short };
      this.s.trainRun = false;
      return this.parts.ways.tripSkipped(way.note);
    }
    const buy = way.kind === "buy" ? key!.buy! : null;
    const legs = buy ? [...buy.toShop.steps, ...buy.fromShop.steps] : (r as Route).steps;
    // The fee at the room the walk ends in, plus the tolls there and back to the loop (SYS-platform-beta/nav-auto-train-checks:
    // a purse that covers only the fee pays a toll on the way and arrives short), and the key item's price. Short: a bank
    // trip first if one is in reach, else the loop collects.
    const at = legs.at(-1)?.to ?? v.room!;
    const fee = costOf(at) + stepsToll(this.s.graph, legs) + this.parts.ways.tollsBack(at) + (buy?.copper ?? 0);
    const have = copperOf(v.purse);
    if (fee > have) {
      this.s.poorFor = { level: v.level, cost: fee };
      const banks = this.s.target.kind === "loop" ? this.s.target.banks ?? [] : [];
      if (!this.s.bankTrip && banks.length > 0 && !this.s.bankEmpty) return this.parts.purse.headToBank(v, { copper: fee - have, why: "train" });
      this.s.note = "can't afford training yet, collecting";
      return true;
    }
    this.s.poorFor = null;
    this.s.trainTrip = { goals: buy ? buy.goals : goals, level: v.level };
    this.s.trainRun = true;
    if (buy) return this.parts.shops.tripBuy(buy, (way as { note: string }).note);
    this.s.leg = "train";
    this.s.route = legs;
    this.s.index = 0;
    this.s.note = "heading to the trainer";
    return true;
  }

  /** After `train`: a new level goes back to the loop; anything else (no money, wrong trainer) stops with the game's answer on screen. */
  trained(v: TravelView): void {
    const trip = this.s.trainTrip!;
    this.s.trainTrip = null;
    if (v.level <= trip.level) {
      this.s.trainRun = false;
      this.parts.lines.stop("Stopped: training didn't take (see the game's answer).");
      return;
    }
    this.s.note = `trained to level ${v.level}`;
    if (this.s.settings.statGoals.length > 0 && this.s.submitStats) {
      // The points the level brought: `train stats` opens the editor; its message arrives before the line is done.
      this.askStats(v);
      return;
    }
    this.parts.planner.plan(v.room!);
  }

  /** `train stats`: the editor opens, or the game refuses (`statsOpened`). */
  private askStats(v: TravelView): void {
    this.s.statsPending = true;
    this.s.statsAlteredBefore = v.statsAltered ?? 0;
    this.s.note = "spending character points";
    this.s.pending = { kind: "answer", at: this.s.now(), line: this.parts.lines.sendLine("train stats"), then: "statsOpened" };
  }

  /**
   * Waiting out a stat spell in the trainer's room (stat-train-buff-wait). False = keep waiting. Something hostile here
   * ends the wait (the run goes on and the points stay banked for the next train).
   */
  waitForStats(v: TravelView): boolean {
    const wait = this.s.statsWait!;
    if (v.hostile.length > 0 || v.room !== this.s.at) {
      this.s.statsWait = null;
      return true;
    }
    if (this.s.now() < wait.next) return false;
    this.askStats(v);
    return false;
  }

  /** A stat train is due (a train trip, or a wait for a stat spell to wear off): stat spells aren't cast (`holdStatBuffs`). */
  buffSettings(): TravelSettings & { holdStatBuffs?: boolean } {
    const due = this.s.settings.statGoals.length > 0 && (this.s.trainTrip !== null || this.s.statsWait !== null);
    return due ? { ...this.s.settings, holdStatBuffs: true } : this.s.settings;
  }

  /** After `train stats`: answer the editor with the plan, or carry on if it never opened (a refusal, altered stats). */
  statsOpened(v: TravelView): void {
    this.s.statsPending = false;
    this.s.statSkip = null;
    const goals = this.s.settings.statGoals;
    if (v.statEditor && this.s.submitStats) {
      const ctx = statPlanContext(v.weight, v.purse ? { ...v.purse } : null, v.statEditor.stats.str.current);
      const { stats, spent } = planStats(v.statEditor, this.s.settings.statGoals, ctx);
      this.s.submitStats(stats);
      this.s.note = spent > 0 ? `spent ${spent} character points` : "no character points to spend";
      const met = spent === 0 && planStats({ ...v.statEditor, cpLeft: Number.MAX_SAFE_INTEGER }, goals, ctx).spent === 0;
      if (spent === 0 && !met) this.s.statSkip = { goals: JSON.stringify(goals), text: "not enough points for a stat goal" };
      this.s.statsWait = null;
    } else if ((v.statsAltered ?? 0) > this.s.statsAlteredBefore && this.s.submitStats) {
      const now = this.s.now();
      this.s.statsWait = { next: now + STATS_RETRY_MS, until: this.s.statsWait?.until ?? now + STATS_WAIT_MAX_MS };
      if (now < this.s.statsWait.until) {
        this.s.note = "waiting for a stat spell to wear off, to train stats";
        return;
      }
      this.s.statsWait = null;
      this.s.note = "a stat spell is still up, so the points wait for the next train";
      this.s.statSkip = { goals: JSON.stringify(goals), text: "stat points wait for the next train" };
    } else {
      this.s.statsWait = null;
      this.s.note = "the stat editor didn't open, carrying on";
    }
    this.parts.planner.plan(v.room!);
  }
}
