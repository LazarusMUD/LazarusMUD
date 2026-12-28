/** Travel runner: the bank trips, the deposit and withdrawal, and the coins a lap's tolls take. */

import type { ReasonWords } from "../../automation/reasons.js";
import type { BankLoop } from "../../automation/partyBank.js";
import { isRoute, type Route } from "../route.js";
import { stepsToll, stepToll } from "../stepCost.js";
import { bankDue, encumbrancePct, floatCopper, topUpDue, tripWay } from "../errands.js";
import { bookWithdraw, withdrawnStep, type ErrandLine, type WithdrawWhy } from "../errandSteps.js";
import { copperOf } from "./limits.js";
import type { TravelView } from "./types.js";
import type { TravelState } from "./state.js";
import type { Parts } from "./parts.js";

export class Purse {
  constructor(
    private readonly s: TravelState,
    private readonly parts: Pick<Parts, "lines" | "ways" | "planner" | "shops" | "training">,
  ) {}

  /** Sends an errand step's line and waits for its answer (`pending.then`). */
  errandLine(step: ErrandLine): void {
    this.s.note = step.note;
    this.s.pending = { kind: "answer", at: this.s.now(), line: this.parts.lines.sendLine(step.line), then: step.then };
  }

  /** Encumbrance as the engine prints it: `trunc(carried * 100 / max)`; null before the `self` push. */
  private encumbrance(v: TravelView): number | null {
    return encumbrancePct(v.weight);
  }

  /**
   * Whether this follower is held at its carry limit (`LootPlan.overLimit` at a pickup), the member's trigger for a bank ask
   * (`automation/partyBank.ts`, as `AutoCombat` holds it): it holds until the weight drops below that, and ends when not following.
   */
  bankFull(v: Pick<TravelView, "party" | "weight">): boolean {
    if (!v.party?.following || (this.s.full !== null && (v.weight?.carried ?? 0) < this.s.full)) this.s.full = null;
    return this.s.full !== null;
  }

  /** A loop with `bankAt`, coins to bank, and encumbrance at the mark with no trip done since it was last under it. */
  wantsBank(v: TravelView): boolean {
    const d = bankDue({
      loopBanks: this.s.target.kind === "loop" && !!this.s.target.banks?.length, bankAt: this.s.settings.bankAt,
      busy: !!(this.s.bankTrip || this.s.trainTrip || this.s.tradeTrip), bankDone: this.s.bankDone, pct: this.encumbrance(v),
      copper: copperOf(v.purse), float: this.floatCopper(),
    });
    if (d.reset) this.s.bankDone = false;
    return d.due;
  }

  /**
   * party-member-bank-request (`automation/partyBank.ts`): answers the members' bank asks. On a loop with banks, free (no
   * trip, party round or fight under way) and under Bank Requests per Hour, the leader sets out on its bank trip as `wantsBank`
   * does (it deposits, then the members deposit with it); any other case is a refusal to the member, sent at once.
   */
  bankAskStep(v: TravelView, foe: boolean): void {
    const loop: BankLoop = this.s.target.kind !== "loop" ? "none" : this.s.target.banks?.length ? "banks" : "noBanks";
    const busy = foe || v.inCombat || this.s.leg !== "loop" || !!(this.s.bankTrip || this.s.trainTrip || this.s.buyTrip) || this.s.funds.active;
    const step = this.s.drops.bankHost.next(this.s.settings.partyBankAsks, loop, busy, v, this.s.now());
    for (const t of step.tells) this.s.tell(t.to, t.signal);
    if (!step.honour) return;
    this.headToBank(v, undefined, step.honour);
    if (!this.s.bankTrip) {
      for (const t of this.s.drops.bankHost.refuse()) this.s.tell(t.to, t.signal);
      return;
    }
    this.s.drops.bankHost.took(this.s.now());
    this.s.note = `heading to the bank for ${step.honour}`; // the walk keeps it (`bankTrip.member`)
  }

  /** The copper a bank trip leaves in the purse: the loop's tolls, or `bankKeep` gold if that is more. */
  floatCopper(): number {
    return floatCopper(this.s.target.kind === "loop", this.lapTolls(), this.s.settings.bankKeep);
  }

  /** The copper one lap of the loop pays in tolls (0 off a loop). */
  lapTolls(): number {
    if (this.s.target.kind !== "loop") return 0;
    this.s.tollTotal ??= stepsToll(this.s.graph, this.s.target.steps);
    return this.s.tollTotal;
  }

  /**
   * On the loop, the purse can't pay a lap's tolls (or the next step's), and a bank trip for it hasn't been made. A lap,
   * not just the next toll: past a toll the bank may be reachable only back through it (s259, Town Gates 1:1381/1382 both
   * ways 5 gold: `SYS-platform-beta/nav-toll-topup-skipped`), so the top-up happens while the bank is still in reach.
   */
  wantsTopUp(v: TravelView): boolean {
    const ready = this.s.target.kind === "loop" && !!this.s.target.banks?.length && !this.s.bankTrip && !this.s.trainTrip && this.s.leg === "loop" && !!v.purse;
    const d = topUpDue({
      ready, nextToll: ready && this.s.route[this.s.index] ? stepToll(this.s.graph, this.s.route[this.s.index]) : 0,
      lapTolls: ready ? this.lapTolls() : 0, copper: copperOf(v.purse), topUpDone: this.s.topUpDone, bankEmpty: this.s.bankEmpty,
    });
    if (d.reset) this.s.topUpDone = false;
    return d.due;
  }

  /**
   * Why a loop at Bank At, or short of its tolls, makes no bank trip (automation-silent-feature-sweep): no way there, the coins
   * already in while the weight stays, or a bank balance that didn't cover the tolls. Null: nothing due, or a trip is under way.
   */
  wait(v: TravelView): ReasonWords | null {
    if (this.s.target.kind !== "loop" || !this.s.target.banks?.length || this.parts.training.onTrip()) return null;
    const at = this.s.settings.bankAt;
    const pct = this.encumbrance(v);
    if (at > 0 && this.s.bankDone && pct !== null && pct >= at) return this.s.bankSkip ?? { text: "still heavy after the bank" };
    if (this.s.bankEmpty && v.purse && copperOf(v.purse) < this.lapTolls()) return { text: "bank can't cover the tolls" };
    return null;
  }

  /** Sets out for the nearest bank within `bankWithin` steps (a light to buy back: any distance, the loop can't go on without it); with none, carries on (false = stopped). */
  headToBank(v: TravelView, withdraw?: { copper: number; why: WithdrawWhy }, member?: string): boolean {
    const goals = this.s.target.kind === "loop" ? this.s.target.banks ?? [] : [];
    const r = this.parts.ways.planAround(v.room!, goals);
    if (withdraw) this.s.topUpDone = true;
    else if (!member) this.s.bankDone = true;
    const key = this.parts.shops.tripKey(v, [goals], r);
    const way = tripWay({ place: "bank", steps: isRoute(r) ? r.steps.length : null, within: withdraw?.why === "light" ? 0 : this.s.settings.bankWithin, open: () => this.tripOpenSteps(v, goals, [goals]), ...key.way });
    if (!withdraw && !member) this.s.bankSkip = way.kind === "skip" ? { text: way.why, short: way.short } : null;
    if (way.kind === "skip") return this.parts.ways.tripSkipped(way.note);
    this.s.bankTrip = { goals, sent: null, ...(withdraw ? { withdraw } : {}), ...(member ? { member } : {}) };
    if (way.kind === "buy") return this.parts.shops.tripBuy(key.buy!, way.note);
    this.s.leg = "bank";
    this.s.route = (r as Route).steps;
    this.s.index = 0;
    this.s.note = "heading to the bank";
    return true;
  }

  /**
   * What the box cost a bank or trainer trip: the steps of its way with the deadly rooms let in, or of the way by the shop that
   * sells its key item when only a deadly way leads to that shop (the note then says deadly rooms, not just "needs a ...").
   */
  tripOpenSteps(v: TravelView, goals: readonly string[], sets: readonly (readonly string[])[]): number | null {
    const plain = this.parts.ways.openSteps(v.room!, goals);
    if (plain !== null || this.s.letIn || !this.parts.ways.shutRooms()) return plain;
    const { buy, bought, fits } = this.parts.ways.lettingIn("all", () => this.parts.shops.tripKey(v, sets, null)).way;
    return buy && !bought && fits ? buy.steps : null;
  }

  /** After `deposit`: the coins gone means it took, and the loop is rejoined; anything else stops with the game's answer on screen. */
  banked(v: TravelView): void {
    const trip = this.s.bankTrip!;
    this.s.bankTrip = null;
    const left = copperOf(v.purse);
    if (trip.sent !== null && left >= trip.sent) {
      this.parts.lines.stop("Stopped: the deposit didn't take (see the game's answer).");
      return;
    }
    this.s.note = "deposited";
    this.s.fundDue = "bank";
    this.s.fundDeposit = true;
    // party-member-bank-request: the members bank here with the leader, which serves any member's ask still waiting.
    this.s.drops.bankHost.served(this.s.now());
    this.s.bankEmpty = false;
    this.s.kitPoor = null;
    this.parts.planner.plan(v.room!);
  }

  /**
   * After `bankbook` at the bank: withdraw what the trip wants, held to the balance just read (the whole want when no reading
   * came, as before). An empty book goes straight to `withdrawn`, which finds the purse unchanged.
   */
  bookRead(v: TravelView): void {
    const take = this.s.bankTrip?.withdraw;
    if (!take) {
      this.parts.planner.plan(v.room!);
      return;
    }
    const read = v.bankDeposit && v.bankDeposit.count > this.s.bookSeen ? v.bankDeposit.copper : null;
    // Short of what the trip needs (the weight cut it), `withdrawn` finds the purse still short and says so.
    const step = bookWithdraw({ want: take.copper, read, purse: v.purse, weight: v.weight });
    if (step.heavy) this.s.heavyBank = true;
    if (!step.line) {
      this.withdrawn(v);
      return;
    }
    this.errandLine(step.line);
  }

  /** After `withdraw`: coins in the purse mean it took; none means the bank holds nothing (training waits for the loop's coins). */
  withdrawn(v: TravelView): void {
    const trip = this.s.bankTrip!;
    this.s.bankTrip = null;
    const heavy = this.s.heavyBank;
    this.s.heavyBank = false;
    // An empty (or too heavy) bank isn't asked again this run.
    const step = withdrawnStep({ sent: trip.sent, copper: copperOf(v.purse), heavy, why: trip.withdraw?.why });
    this.s.note = step.note;
    if (step.empty) this.s.bankEmpty = true;
    this.s.fundDue = "bank";
    this.parts.planner.plan(v.room!);
  }
}
