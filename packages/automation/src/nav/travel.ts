/**
 * The travel runner (`SYS-platform-beta/nav-travel-mode`, spec `mmud/docs/systems/client-navigation.md`
 * §4.2–4.5): plays out a destination ("take me to the bank") or a loop (walk a circuit and fight), room by
 * room, over a route from `planRoute`. Client only: it sends what a player would type, one command at a
 * time, and waits until the engine says that line has finished (`done`, SYS-platform-beta/nav-runner-sync)
 * before the next. A line can wait seconds in the game's delay queue; reading any prompt as its answer sent
 * moves twice and walked off the route (bug 8).
 *
 * What it knows of the game is sourced: exit rules from `nav/gates.ts` (the engine's); sneak as a player
 * reads it from the terminal (`stream/matchers.ts` sneakLine: a failed roll looks like success until a move
 * prints no "Sneaking...", F-112), healing spells by the HEAL ability in the spell data. Escaping a fight is
 * walking away: there is no flee command (F-021).
 *
 * This file holds the order of one decision (`decide` and its phases) and the next step along the route (`walk`). The rest is in
 * `travel/`, one object each. `state.ts` (`TravelState`) holds everything the run remembers; the parts hold methods only, take the state
 * and the other parts they use in their constructor, and reach them as `this.s` and `this.parts` (`parts.ts`):
 *   lines       the lines sent and what came back: `stop`, `command`, `holdFor`, `heldNow`, `saidLanded`
 *   ways        route searches and what they avoid: `planAround`, `planSafe`, `routeAround`, `withYes`, `replanDeadly`
 *   planner     the plan for the goal: `plan`, `lapRoute`, `setOut`, `travelTo`, `surprise`, `advance`
 *   flight      `flee`, `retreat`, `retreatToSafe`, `pvpCheck`
 *   purse       the bank: `headToBank`, `banked`, `withdrawn`, `bankFull`, `lapTolls`
 *   partyFunds  the members' tolls and key items: `fundStep`, `tripFunds`, `tripRound`
 *   shops       `headToShop`, `headToLight`, `headToTrade`, `kitStep`, `bought`
 *   keys        `headToKey`, `keyStep`, `keyFightNext`, `routeKeyPickup`
 *   training    `headToTrainer`, `trained`, `askStats`, `headToMember`
 *   partyWaits  `gathered`, `regroupHold`, `keyDoorWait`, `headBack`, `freshenAsk`
 *   search      hidden exits and traps: `searchMore`, `askPartySearch`, `trapPrep`
 *   doors       `workDoor`, `obstacleStep`, `partyDoorHold`, `backOffFromDoor`
 *   answers     `settle`, `refused`, `falling`, `swept`
 *   fight       `decideFightAids`, `decideEngaged`, `decideOpen`, `fightFoes`
 * A comment elsewhere that names a method of `travel.ts` means the part that holds it. Limits and types: `limits.ts`, `types.ts`.
 */

import { trainNeeds } from "../automation/partyTrain.js";
import { partyHold } from "../automation/partyProtocol.js";
import { BLIND_NOTE } from "../automation/blind.js";
import { CANNOT_ACT_NOTE, DOWN_NOTE, HELD_NOTE, urgentNow } from "../automation/cannotAct.js";
import { fearView } from "../automation/fear.js";
import { freesDropped } from "../automation/partyCure.js";
import { buffReasons } from "../automation/reasons.js";
import { careReasons } from "../automation/careReasons.js";
import { aidsFight } from "./aidSteps.js";
import { CombatLayer, type CombatView } from "../automation/combat.js";
import { castsHeldBlindCures, curesMembersHeldBlind } from "../automation/profile.js";
import { darkHeld, darkHold, wantsPartyLight } from "../automation/darkHold.js";
import { lampLitOf } from "../automation/carriedLight.js";
import { may, stepOrder, type StepKind } from "../automation/stepOrder.js";
import { splitView } from "../automation/coinSplit.js";
import { exitShownClosed } from "./doorState.js";
import { stepKey } from "./route.js";
import { chanceLever } from "./routeLevers.js";
import { stepDamage, stepToll } from "./stepCost.js";
import type { HurtingRooms } from "./roomHurts.js";
import { harmStopWhy, restHarm, restPlace, timedWaitStep } from "./recoverySteps.js";
import { emptyLapStep } from "./walkOnSteps.js";
import { holdStep, lapCoinsStep } from "./holdSteps.js";
import { aidStep, coinRecheckStep, pickupStep, routeKeyStep } from "./groundSteps.js";
import { darkNotice, emptySeen, fleeDue, hardStop, hitHere, hostileMark, leaveChecked, leaveNearLap, leaveWay, promptsOnly, pvpStops } from "./startSteps.js";
import { bankArrival, buyArrival, TRAIN_LINE, tradeArrival } from "./errandSteps.js";
import { itemStock } from "../automation/itemUse.js";
import { READ_PACK } from "../automation/readPack.js";
import { ANSWER_TIMEOUT_MS, DARK_NOTICE, AVOID_MS, SKIP_NOTE_MS, FOLLOWED_REST_WAIT_MS, FOLLOWER_LOST_MS, crowdedStop, MAX_TRIES, copperOf, EMPTY_MEMORY, BACK_THROUGH_NOTE } from "./travel/limits.js";
import { type TravelSettings, type TravelView, trainView, type DecideStart, type DecideMet, type LootList, type MoveInFlight, type MonsterRule, type TravelStatus } from "./travel/types.js";
import type { LostAsk, PartyDrops } from "../automation/droppedMembers.js";
import type { KeyOffer } from "./keyDetour.js";
import type { LoopDrops } from "../model/serverOptions.js";
import { TravelState } from "./travel/state.js";
import type { Parts } from "./travel/parts.js";
import { Lines } from "./travel/lines.js";
import { Ways } from "./travel/ways.js";
import { Planner } from "./travel/planner.js";
import { Flight } from "./travel/flight.js";
import { Purse } from "./travel/purse.js";
import { PartyFunds } from "./travel/partyFunds.js";
import { Shops } from "./travel/shops.js";
import { LightBack, SAFE_STOP_NOTE } from "./travel/lightBack.js";
import { Keys } from "./travel/keys.js";
import { Training } from "./travel/training.js";
import { PartyWaits } from "./travel/partyWaits.js";
import { Search } from "./travel/search.js";
import { Doors } from "./travel/doors.js";
import { Answers } from "./travel/answers.js";
import { Fight } from "./travel/fight.js";

export { DEFAULT_TRAVEL_SETTINGS, NO_LOOT, type TravelSettings, type KitItem, type LootList, type LootTrade, type MonsterRule, type MoveInFlight, type TravelTarget, type TravelView, type TravelStatus, type TravelDanger } from "./travel/types.js";
export { DARK_NOTICE, ANSWER_TIMEOUT_MS, LATE_SIGN_MS, DROP_WAIT_MS, HELD_RETRY_MS, REFUSED_RESEND_MS, REFUSED_REPEATS_MAX, STRUCK_STAYS, STATS_RETRY_MS, STATS_WAIT_MAX_MS, EMPTY_LAP_WAIT_MIN_MS, EMPTY_LAP_WAIT_MAX_MS, spawnWaitMs, AVOID_MS, MAX_DOOR_BACKOFFS, MAX_CROWD_BACKOFFS, CROWD_PARTY_WAIT_MS, SKIP_NOTE_MS, MAX_JUMP_MISSES, crowdedStop, KEY_DOOR_WAIT_MS, MAX_REPLANS, BASHES_BEFORE_DETOUR, KEY_HUNT_MS, KEY_RELOOK_MS } from "./travel/limits.js";
export { TIMED_SLACK_MS } from "./recoverySteps.js";
export { SEARCH_BACKOFF_MS, SEARCH_BACKOFF_MAX_MS, SEARCH_LONG } from "./searchBackoff.js";
export { TRAP_SEARCHES, TRAP_DISARMS, TRAP_REARM_MS } from "./trapCounts.js";

export class TravelRunner {
  private readonly s: TravelState;
  private readonly parts: Parts;

  constructor(...given: ConstructorParameters<typeof TravelState>) {
    const s = this.s = new TravelState(...given);
    const parts = {} as Parts;
    parts.lines = new Lines(s, parts);
    parts.ways = new Ways(s, parts);
    parts.planner = new Planner(s, parts);
    parts.flight = new Flight(s, parts);
    parts.purse = new Purse(s, parts);
    parts.partyFunds = new PartyFunds(s, parts);
    parts.shops = new Shops(s, parts);
    parts.light = new LightBack(s, parts);
    parts.keys = new Keys(s, parts);
    parts.training = new Training(s, parts);
    parts.partyWaits = new PartyWaits(s, parts);
    parts.search = new Search(s, parts);
    parts.doors = new Doors(s, parts);
    parts.answers = new Answers(s, parts);
    parts.fight = new Fight(s, parts);
    parts.walk = (v, kind) => this.walk(v, kind);
    this.parts = parts;
  }

  get status(): TravelStatus {
    return this.s.status;
  }
  get link(): TravelState["link"] {
    return this.s.link;
  }
  /** The player's yes, for this run, to a way through deadly rooms (`TravelState.deadlyOk`). */
  get deadlyOk(): boolean {
    return this.s.deadlyOk;
  }
  set deadlyOk(yes: boolean) {
    this.s.deadlyOk = yes;
  }
  /** The light this run had before this runner (`TravelStatus.light`): lost meanwhile, a loop still buys it back. */
  set light(item: string | undefined) {
    this.s.light.had ??= item ?? null;
  }
  /** A bot's own hurting rooms (`TravelState.hurting`); never set for a player's run. */
  set hurting(rooms: HurtingRooms | undefined) {
    this.s.hurting = rooms;
  }

  /** The move the run typed and is still waiting to land, or null (`Lines`). */
  moveInFlight(): MoveInFlight | null {
    return this.parts.lines.moveInFlight();
  }

  /** The move the run this one takes over from left unanswered; set before the first look (`Answers.beforeUnanswered`). */
  set after(move: MoveInFlight | null) {
    this.s.after = move;
  }

  /** Ends the run, with the reason the player reads (`Lines`). */
  stop(why: string): void {
    this.parts.lines.stop(why);
  }

  /** The player sent a line that holds the run until it is done (`Lines`). */
  holdFor(line: number, moves = true): void {
    this.parts.lines.holdFor(line, moves);
  }

  /** Whether the load is over the bank mark (`Purse`). */
  bankFull(v: Pick<TravelView, "party" | "weight">): boolean {
    return this.parts.purse.bankFull(v);
  }

  /** The player who attacked this character, or null (`Flight`). */
  get attackedBy(): string | null {
    return this.parts.flight.attackedBy;
  }

  /** Trace only (SOAK_RUNNER_TRACE, I37 soak-planner-move-burst-throttled): the leg, the step and the line the runner waits on. */
  traceState(): Record<string, unknown> {
    const p = this.s.pending;
    const step = this.s.route[this.s.index];
    return {
      leg: this.s.leg, index: this.s.index, routeLen: this.s.route.length, step: step ? `${step.kind}:${step.from}>${step.to}:${step.command}${step.probe ? ":probe" : ""}` : null,
      pending: p ? (p.kind === "move" ? { kind: "move", line: p.line, to: p.step.to, heard: p.heard ?? null } : { kind: "answer", line: p.line, then: p.then ?? null }) : null,
    };
  }

  /** Read the session's drop memory (`StreamCore.partyDrops`, party-drops-session-memory) instead of this runner's own. */
  /** SYS-platform-beta/travel-key-detour: the key sources the trip may fetch from (read at each re-plan). */
  shareKeys(sources: () => { offers: readonly KeyOffer[]; mode: LoopDrops }): this {
    this.s.keySources = sources;
    return this;
  }

  shareDrops(drops: PartyDrops): this {
    this.s.drops = drops;
    this.s.ownDrops = false;
    return this;
  }

  /**
   * The settings, monster rules and item list edited while the run goes on (SYS-platform-beta/run-settings-live, owner
   * s478): they apply from the next decision. What is under way stays: the route, the lap, buff timers, a rest, a trip.
   * A buff rule added now is down, so it is cast at the next chance.
   */
  reconfigure(settings: TravelSettings, rules: ReadonlyMap<string, MonsterRule>, loot: LootList): void {
    this.s.settings = settings;
    this.s.rules = rules;
    this.s.loot = loot;
    this.s.combat.retune(settings);
  }

  /**
   * The deadly rooms as they are now (`TripDangers`): a party member's list came or changed, someone joined or left, the leader or
   * this character changed (way-round-every-trip). With Go Around Deadly Rooms on, the way under way is planned again (`replanDeadly`).
   */
  redanger(lethal: ReadonlyMap<string, string>): void {
    const was = this.s.danger.lethal;
    if (was === lethal) return;
    this.s.danger = { ...this.s.danger, lethal };
    if (was?.size === lethal.size && [...lethal.keys()].every((k) => was.has(k))) return;
    this.s.offLapDeadly = undefined;
    this.s.deadlyMoved = true;
  }

  update(view: TravelView): void {
    this.s.lastView = view;
    if (!this.s.running) return;
    this.parts.keys.countKeyKills(view);
    const link = this.s.link.check();
    if (link === "hold") return;
    if (link === "resumed") this.rearm();
    if (!this.relinked(view)) return;
    this.parts.search.partySearchCheck(this.parts.lines.known(view));
    const before = JSON.stringify(this.s.status);
    this.decide(view);
    this.s.buffWaits = this.s.buffs.waits(this.parts.training.buffSettings(), view, this.s.now());
    const trade = this.parts.shops.tradeWait(view);
    for (const left of this.s.pickups.takeLeft()) this.s.why.tell(left, this.s.now());
    this.s.reasons = this.s.why.update([
      ...buffReasons(this.s.buffWaits), ...careReasons({
        combat: this.s.combat, support: this.s.support, buffs: this.s.buffs, settings: this.s.settings, view: { ...view, dropped: this.s.drops.members },
        now: this.s.now(), afraid: this.s.fear.holding, lightNote: false,
        ...(aidsFight({ loop: this.s.target.kind === "loop", attacked: this.s.settings.attacked }) ? {} : { walksAway: { attacked: this.s.attacked } }),
      }), this.s.restBlocked && !view.inCombat ? { text: "can't rest: monster here" } : null, trade, this.parts.shops.sellWait(view),
      // Only a loop picks loot up.
      this.s.target.kind === "loop" ? this.s.pickups.heavyWait(view, this.s.settings.pickupLimit) : null,
      this.parts.purse.wait(view), ...this.parts.training.waits(view),
      ...this.s.drops.bankHost.needs(view, this.s.now()), ...trainNeeds(view, this.s.now(), this.s.host.trip?.name),
    ], this.s.now());
    this.s.lastHp = view.hp;
    if (JSON.stringify(this.s.status) !== before) this.s.onChange(this.s.status);
  }

  /** The link is back after a silent cut: every answer watchdog gets its full wait again from now. */
  private rearm(): void {
    const now = this.s.now();
    if (this.s.pending) this.s.pending.at = now;
    if (this.s.fleeWait) this.s.fleeWait.at = now;
    this.s.pause.rearm(now);
    this.s.relink.rearm(now);
  }

  /** After a resume (`RelinkSync`): false while the room is not known yet. A move that didn't leave its room is sent again. */
  private relinked(v: TravelView): boolean {
    const moving = this.s.pending?.kind === "move" || this.s.fleeWait !== null || this.s.pause.active;
    const at = this.s.relink.check(v, moving, this.s.now(), ANSWER_TIMEOUT_MS, () => this.parts.lines.sendLine(""));
    if (at === "go") return true;
    if (at === "late") this.parts.lines.stop("Stopped: the game didn't answer.");
    if (at !== "synced") return false;
    const p = this.s.pending;
    if (p?.kind === "move" && v.room === p.step.from && !this.parts.lines.saidLanded(v, p)) this.s.pending = null;
    if (this.s.fleeWait && v.room === this.s.fleeWait.step.from) {
      this.s.fleeWait = null;
      this.s.fleeSteps--;
    }
    return true;
  }

  /** The player's answer to `TravelStatus.lost`, the question as it was shown: Go Back, or Go On Without. Acted on at once. */
  answerLost(ask: LostAsk, goBack: boolean): void {
    if (!this.s.running) return;
    this.s.drops.heavyMembers.answer(ask, goBack, this.s.now());
    this.tick();
    this.s.onChange(this.s.status);
  }

  /** A timer tick with no new state: only timeouts can fire. */
  tick(): void {
    if (this.s.lastView) this.update(this.s.lastView);
  }

  /**
   * One decision of the run, in the runner's one priority order. Each phase below returns what the later phases read, or
   * nothing once it has acted (sent a line, stopped, held): the decision ends there. The phases run in this order only.
   */
  private decide(view: TravelView): void {
    if (this.parts.answers.beforeUnanswered(view)) {
      this.s.note = "waiting for your last move";
      return;
    }
    if (this.s.leaveNow) return this.decideLeave(view);
    const start = this.decideStart(view);
    if (!start) return;
    const aids = this.parts.fight.decideFightAids(start);
    if (!aids) return;
    const fight = this.parts.fight.decideEngaged(aids);
    if (!fight) return;
    const met = this.parts.fight.decideOpen(fight);
    if (!met) return;
    if (!this.decideGround(met)) return;
    this.s.errandWait = null; // the errands get their turn now
    this.s.errandTurn = false;
    if (met.leaving) this.s.tries.coins = 0; // it may stay here for hours: the next turn may pick up again
    if (!this.decideRecovery(met)) return;
    if (!this.decideHolds(met)) return;
    if (!this.decideErrands(met)) return;
    if (met.leaving && !this.parts.training.onTrip()) return; // nothing to walk for (coins taken, the fee short): fight on
    this.decideWalkOn(met);
  }

  /**
   * SYS-platform-beta/step-back-in-fight (owner 2026-12-15 "don't wait"): while a Step Back is in the room it was pressed in, its
   * move is all it sends: no fight, heal, rest, pickup, party hold or flee. A door or trap in the way is worked as on any trip, and a
   * move the game refuses with nothing left to try ends the press (`settle`). Out of the room, it is an ordinary trip again.
   */
  private decideLeave(view: TravelView): void {
    const leave = this.s.leaveNow!;
    this.s.heard = view.heardCount ?? 0;
    if (this.s.obstacleDue && this.s.lastSentLine > this.s.obstacleDue.line) this.s.obstacleDue.stale = true;
    this.s.facts = { defend: false, dark: false, recover: false, obstacle: this.s.obstacleDue !== null };
    this.s.tier = stepOrder(this.s.facts);
    const v = this.parts.lines.known(view);
    const hard = hardStop(v);
    if (hard === "noRoom" || !v.room) return this.parts.lines.stop("Stopped: the client doesn't know which room you're in.");
    if (hard === "down") return this.parts.lines.stop("Stopped: you're down.");
    leave.from ??= v.room;
    if (this.s.at === null) {
      this.s.at = v.room;
      if (!this.parts.planner.plan(v.room)) return;
    }
    if (this.s.pending && !this.parts.answers.settle(v)) return;
    // Out of the room, or no step to send from here (a shut timed exit is waited for): an ordinary trip from here on.
    if (v.room !== leave.from || !this.s.route[this.s.index]) {
      this.s.leaveNow = null;
      return this.decide(view);
    }
    if (this.s.partyDoorWait && !this.parts.doors.partyDoorHold(v)) return;
    this.walk(v, "escape");
  }

  /** Decision phase 1: sync with the view, the hard stops, the flee, a pending answer, the player's pause, a move off the route. */
  private decideStart(view: TravelView): DecideStart | void {
    const heardBefore = this.s.heard;
    this.s.heard = view.heardCount ?? 0;
    // A record left over from an earlier decision yielded to a fight, the light hold or a rest: the door may have changed
    // meanwhile, so the chain resumes by sending the move again to read it (its tries kept), as before the order. Stale only
    // once a line went after its answer (a rest, a cast, a blow): a hold that sent nothing leaves the answer the latest, so
    // the chain goes on from it (runner-refusal-resend-on-hold-flip: a hold due on alternate views resent the move forever).
    if (this.s.obstacleDue && this.s.lastSentLine > this.s.obstacleDue.line) this.s.obstacleDue.stale = true;
    this.s.facts = { defend: false, dark: false, recover: false, obstacle: this.s.obstacleDue !== null };
    this.s.tier = 5;
    const dark = view.tooDark ?? 0;
    this.s.darkBase ??= dark;
    if (darkNotice({ dark, base: this.s.darkBase, shown: !!this.s.darkNotice })) this.s.darkNotice = DARK_NOTICE;
    let v = this.parts.lines.known(view);
    // automation-fear-refusal: afraid, no cast is chosen (the fear refuses heals and buffs too) and fight lines are held, one let
    // through now and then as the probe (`command`); moves, item heals and cures go on. The refused attack was no failed try.
    const wasAfraid = this.s.fear.holding;
    if (this.s.fear.update(v.afraid === true, this.s.now())) {
      if (!wasAfraid) this.s.combat.attackEaten();
      if (!this.s.fear.probeDue(this.s.now())) v = fearView(v);
    }
    if (this.s.ownDrops) this.s.drops.step(v, this.s.now());
    // party-leader-down-member-behind: knocked down or up again, said to the members who followed (ADR-0032 `leader` route).
    const leaderTell = this.s.drops.leaderTell();
    if (leaderTell) this.s.tell(leaderTell.to, leaderTell.signal);
    const hard = hardStop(v);
    // run-cannot-move-hold: a death ends the run; a knock-down is waited out, whoever aids or heals the character up again.
    this.s.deathsSeen ??= v.deaths ?? 0;
    if ((v.deaths ?? 0) > this.s.deathsSeen) return this.parts.lines.stop("Stopped: you died.");
    if (hard === "noRoom" || !v.room) return this.parts.lines.stop("Stopped: the client doesn't know which room you're in.");
    if (this.s.darkRoom !== null && this.s.darkRoom !== v.room) this.s.lapUnseen = true;
    this.s.darkRoom = v.roomDark === true ? v.room : null;
    if (hard === "down") {
      this.parts.lines.holdMove(v, true);
      this.s.note = DOWN_NOTE;
      return;
    }
    // automation-cannot-act-hold: the last line was refused. Something urgent goes on below, one line a refusal; else a look now and then.
    const { act, eaten } = this.s.cannotActWatch.step(v, () => this.urgent(v), this.s.now());
    for (const { text: line, back } of eaten) {
      // nav-gated-loop-black-fortress-run: an attack the refusal ate started no fight by the foe's doing; it isn't one of the
      // tries that stop the run (a dark mage's confusion ate three in a row at 7:1258).
      this.s.round.eaten(line, this.s.combat.castsAttack(line));
      this.s.combat.lineEaten(line, back);
    }
    this.parts.lines.resendRefused(v);
    if (act !== "free") {
      this.parts.lines.holdMove(v, false);
      this.s.note = CANNOT_ACT_NOTE;
      // Not `command`: the look must not take the place of a move still to be read (it landed as the hold began).
      if (act === "look") this.parts.lines.sendLine("l");
      if (act !== "try") return;
    }
    if (this.s.pending?.kind === "answer" && this.s.pending.again !== undefined && v.linesDone >= this.s.pending.line) {
      const { then, again } = this.s.pending;
      this.s.pending = { kind: "answer", at: this.s.now(), line: this.parts.lines.sendLine(again), heard: this.s.heard, ...(then ? { then } : {}) };
      return;
    }
    if (this.s.held?.freed !== undefined && (v.freedLines ?? 0) > this.s.held.freed) this.s.held = null;
    // A player who only walks in stops nothing (owner 2026-11-09); one who attacks is answered (`playerAttacked`).
    const pvp = this.parts.flight.pvpCheck(v);
    if (pvp && pvpStops({ attacker: pvp, playerAttacked: this.s.settings.playerAttacked })) return this.parts.lines.stop(`Stopped: ${pvp} attacked you.`);

    this.s.stealth.see(v);
    if (this.s.at === null) {
      this.s.at = v.room;
      if (!this.parts.planner.plan(v.room)) return;
    }
    // A room whose own spell hurts (`RoomNode.harm`, Silver River) is never somewhere to back off to and rest.
    const empties = emptySeen({ seen: this.s.emptySeen, room: v.room, monsters: v.monsters.length, harm: !!this.parts.flight.harmAt(v.room), cap: EMPTY_MEMORY });
    if (empties) {
      this.s.lastEmpty = v.room;
      this.s.emptySeen = empties;
    }
    const mark = hostileMark({ hostile: v.hostile.length, monsters: v.monsters.length });
    if (mark === "set") this.s.hostileAt.set(v.room, this.s.now() + AVOID_MS);
    else if (mark === "clear") this.s.hostileAt.delete(v.room);
    this.parts.flight.seeFollowers(v, heardBefore);
    // One that only followed in was met before: a lap that found nothing new is still an empty one.
    if (this.s.target.kind === "loop" && this.parts.flight.othersHere(v)) this.s.lapSawMonster = true;
    // Hit while standing in a room with something hostile: attacked (D6). A listed monster's blow at the player, hit or miss,
    // is an attack too: a skeleton that only ever missed left the run re-sending `rest` under it
    // (SYS-platform-beta/travel-fight-back-on-miss, tester #58).
    const same = v.room === this.s.at;
    const striker = same ? this.parts.fight.strikerHere(v) : null;
    // A view that counts no lines (heardCount unset) is never read as silent.
    const silent = v.heardCount !== undefined && promptsOnly(this.parts.lines.linesSince(v, heardBefore));
    const hit = hitHere({ same, lastHp: this.s.lastHp, hp: v.hp, hostile: v.hostile.length, harm: !!this.parts.flight.harmAt(v.room), striker: !!striker, sick: this.s.combat.tooSick(), silent });
    if (hit.attacked) this.s.attacked = true;

    const cv: CombatView = { ...v, spells: v.spells, castReady: this.s.round.ready(this.s.now()) };
    // A room spell's fight is held across a kill's (automation-room-spell-ladder) while a monster this run fights is here
    // the same list the fight reads (SYS-platform-beta/room-spell-hold-attack-ruled: an attack-ruled one the game doesn't mark
    // hostile holds it; an ignored, avoided or left one doesn't).
    this.s.combat.watchRoom({ ...cv, foes: this.parts.fight.fightFoes(v, cv, striker).foes, monsters: v.monsters, strangers: v.strangers }, this.s.now());
    // A heal for the fight (client-heal-in-combat) comes before the run mark: while one is due, the fight goes on.
    const heal = this.s.target.kind === "loop" || this.s.settings.attacked !== "walk" ? this.s.combat.fightHeal(cv, this.parts.fight.opening(v, cv, striker)) : null;
    // In a key fight's room with no way out (travel-guard-fight-no-retreat, owner s653) the run has nowhere to go: the fight
    // goes on, heals and all, instead of a run that would stop the trip mid-fight ("nowhere safe to run").
    // Held (run-cannot-move-hold): no way out of any room, so it fights, heals and cures on the same way until it can move.
    const cornered = this.parts.flight.cornered(v) || this.parts.lines.heldNow();
    const runDue = this.s.combat.mustRun(cv) && !heal;
    // Low on HP with something hostile here: run until a room has nothing hostile (the recovery step below then rests).
    // Hurt in this room with nothing hostile in sight (a dark room, an unseen attacker: s354 live pass) counts as attacked too.
    const { hurtUnseen } = hit;
    // A move still on its way is waited for (`moveUnanswered`): the flight starts in the room the answer finds the run in. A blow
    // from something unseen is remembered for a move that was refused (`fleeOwed`); of a Leave on Sight monster, only that its
    // room is marked avoided already.
    const unanswered = this.parts.answers.moveUnanswered(v);
    const owed = this.s.fleeOwed?.room === v.room ? this.s.fleeOwed : null;
    if (!unanswered) this.s.fleeOwed = null;
    const unsafe = hurtUnseen || !!owed?.unsafe;
    const flightDue = fleeDue({ runDue, cornered, fleeing: this.s.fleeing, hostile: v.hostile.length, inCombat: v.inCombat, hurtUnseen: unsafe });
    if (flightDue && unanswered) this.s.fleeOwed = { room: v.room, unsafe, monster: owed?.monster ?? null };
    else if (flightDue) this.parts.flight.startFlee(unsafe ? v.room : null, this.s.combat.runWhy(cv), v);
    // Leave on Sight (SYS-platform-beta/automation-monster-priority-flee): out at once, even mid-fight, by the same run (toward a
    // room seen empty); the room is then routed round as for Avoid. Never fought (the foe lists below drop it).
    const leaving = leaveChecked({ running: this.s.running, fleeing: this.s.fleeing, cornered }) && v.room ? this.parts.flight.leaveMonster(v) : null;
    // On a lap (SYS-platform-beta/skip-boss-through-room-loops, owner rule 3): out by the lap's own next step, so a room the lap
    // must pass through is passed and the lap ends. Judged once the move in flight has landed (`leaveWay` below).
    const lapNear = !!leaving && leaveNearLap({ loop: this.s.target.kind === "loop", leg: this.s.leg, landing: this.s.pending?.kind === "move", last: this.s.index === this.s.route.length - 1 });
    // One that only followed in was left already: the trip's own next step leaves it again, for a way back would have it follow too.
    // A line still to be answered (a rest, a door's) or a refused move is settled first, and the walk or the door's work goes on.
    const goOn = !!leaving && !lapNear && !this.parts.flight.metHere(v, "leave");
    if (leaving && !lapNear && !goOn) this.leaveBack(v, leaving, unanswered);
    if (this.parts.answers.swept(v, heardBefore)) return;
    if (this.s.pending && !this.parts.answers.settle(v)) return;
    v = this.parts.lines.known(v);
    if (!v.room) return;
    if (!this.s.running) return;
    // That answer was the one waited for, a landing the screen doesn't show (`Lines.known`): asked again of the room it is in.
    if (unanswered && !this.s.fleeing && !this.parts.answers.moveUnanswered(v) &&
      fleeDue({ runDue, cornered, fleeing: false, hostile: v.hostile.length, inCombat: v.inCombat, hurtUnseen: false }))
      this.parts.flight.startFlee(null, this.s.combat.runWhy(cv), v);
    if (this.s.fleeing && !this.parts.flight.flee(v)) return;
    const held = this.s.pause.check(this.s.at, v.room, v.linesDone, this.s.now());
    if (held === "wait") {
      this.s.note = "waiting for your command";
      return;
    }
    if (held === "moved") return this.parts.lines.stop("Stopped: you moved.");
    if (this.s.statsWait && !this.parts.training.waitForStats(v)) return;
    if (v.room !== this.s.at) {
      // Moved without a move of ours (summoned, teleported, a flee by the game): re-plan from here.
      this.s.at = v.room;
      if (!this.parts.planner.surprise(v.room, "you were moved off the route")) return;
    }
    // No step ahead (the end of a flight, a shop, a key's room): planned from here, so the run walks on. A wait for a timed exit stays.
    // At the end of the way back for a member, the later steps invite it and plan on.
    if (goOn && !this.s.route[this.s.index] && !this.s.timedWait && this.s.leg !== "rejoin" && !this.parts.planner.plan(v.room)) return;
    // Still none: this is the room the run came to (an errand's), and its business is done with the monster beside it.
    const business = goOn && !this.s.route[this.s.index];
    this.s.besideFollower = goOn;
    const stays = business || (goOn && !runDue && this.leaderStays(v, cv, heal !== null));
    if (goOn && !stays && !this.membersFirst(v, cv)) return;
    if (leaving && (lapNear || goOn) && !stays) {
      if (leaveWay({ lap: goOn || this.s.leg === "loop", stepFromHere: this.s.route[this.s.index]?.from === v.room }) === "on") {
        const met = this.parts.flight.metHere(v, "leave");
        if (met) this.s.danger.learn?.(v.room, `where you saw ${met}`);
        this.s.skipNote = { text: `leaving: ${leaving} is here`, until: this.s.now() + SKIP_NOTE_MS };
        return this.walk(v, "escape", goOn && !this.s.combat.mustRun(cv)); // under the run mark it waits for nobody
      }
      this.leaveBack(v, leaving, false);
      if (!this.parts.flight.flee(v)) return;
    }
    // `v.room` was checked above (`if (!v.room) return`); the narrowing doesn't carry into the context's type by itself.
    return { v: v as DecideStart["v"], cv, heal, cornered, runDue, striker };
  }

  /** Whether a line refused as it can't act is worth typing again at once (`CannotActWatch`): a fight, a run going, a wound just taken. */
  private urgent(v: TravelView): boolean {
    const struck = this.s.attacked || (this.s.lastHp !== null && v.hp < this.s.lastHp);
    return urgentNow({
      hostile: v.hostile.length > 0, inCombat: v.inCombat, leaving: this.s.fleeing || this.parts.flight.leaveMonster(v) !== null,
      hurt: struck && this.s.combat.mustRun(v),
    });
  }

  /** Leave on Sight off a lap: out by the flight (toward a room seen empty), and the room is routed round for a while, as for Avoid,
   *  unless the monster only followed in. */
  private leaveBack(v: TravelView, monster: string, unanswered: boolean): void {
    const room = v.room!;
    const met = this.parts.flight.metHere(v, "leave");
    if (met && this.s.fleeOwed?.monster !== monster) {
      this.s.avoid.set(room, this.s.now() + AVOID_MS);
      this.s.danger.learn?.(room, `where you saw ${met}`);
    }
    if (unanswered) {
      // The run is on its way out already: a landing is the leaving, and a refusal starts the flight.
      this.s.fleeOwed = { room, unsafe: this.s.fleeOwed?.unsafe ?? false, monster };
      return;
    }
    this.parts.flight.startFlee(room, `${monster} is here`, v);
    this.s.fleeLeaving = true;
    this.s.fleeMet = met !== null;
  }

  /** Decision phase 5: what the fight left on the ground (a party look, coins, items), a route key, party support. */
  private decideGround(c: DecideMet): true | void {
    const { v, cv, crowd } = c;
    if (!crowd && this.s.target.kind === "loop" && this.s.tries.coins < MAX_TRIES) {
      // SYS-platform-beta/party-leader-coin-retries: the not-here line naming a coin pile means a member (or anyone) got there
      // first, and this ground list is stale. A bare Enter once shows what's left (the rest, if the taker couldn't carry it all;
      // the brief room under a FULL status line, no `look` fallback: automation-ground-refresh-enter); a second refusal after it
      // leaves this room's pickups.
      const recheck = coinRecheckStep({ refused: this.s.pickups.refusedByTaker(v), relookedHere: this.s.relooked === v.room });
      if (recheck.kind === "recheck") {
        this.s.pickups.forget();
        this.s.relooked = v.room;
        this.s.note = recheck.note;
        return this.parts.lines.command(recheck.command, v);
      }
      if (recheck.kind === "giveUp") {
        this.s.pickups.forget();
        this.s.tries.coins = MAX_TRIES;
      }
    }
    if (!crowd && this.s.target.kind === "loop" && this.s.tries.coins < MAX_TRIES) {
      this.s.pickups.noteRefused(v);
      const loot = this.parts.training.lootHere(v);
      if (loot.overLimit && v.party?.following) this.s.full = v.weight?.carried ?? 0;
      const pick = pickupStep({ commands: loot.commands, overLimit: loot.overLimit, rule: this.s.settings.overLimit, limit: this.s.settings.pickupLimit });
      if (pick.kind === "stop") return this.parts.lines.stop(pick.why);
      if (pick.kind === "pick") {
        this.s.tries.coins++;
        this.s.note = loot.kept && this.s.keyTrip ? `${pick.note}, leaving room for the ${this.s.keyTrip.item}` : pick.note;
        this.s.pickups.record(v, loot.commands);
        this.s.typed.together(loot.commands, () => {
          this.s.tries.coins = Math.max(0, this.s.tries.coins - 1);
          this.s.pickups.forget();
        });
        for (const line of pick.lines) this.parts.lines.sendLine(line);
        return this.parts.lines.command(pick.command, v);
      }
    } else if (!crowd && this.s.target.kind === "loop") this.s.pickups.outOfTries(v, this.s.settings.pickupLimit, new Set(this.s.settings.leaveCoins));

    const key = routeKeyStep(crowd ? null : this.parts.keys.routeKeyPickup(v));
    if (key.kind === "key") {
      this.s.note = key.note;
      this.parts.lines.sendLine(key.line);
      return this.parts.lines.command(key.command, v);
    }

    if (this.partyAid(v, cv, !!crowd)) return true;
  }

  /** A bot's walk, not its lap, is about to leave a room that doesn't hurt it for one that does. */
  private crossingNext(room: string): boolean {
    const step = this.s.route[this.s.index];
    if (!this.s.hurting || !step || step.from !== room || this.s.leg === "loop" || this.s.leg === "retreat") return false;
    const hot = this.s.hurting.rooms();
    return hot.has(step.to) && !hot.has(room);
  }

  /** Decision phase 6: the order's facts and tier, the recovery step (cure, back-off, rest) and the light step. */
  private decideRecovery(c: DecideMet): true | void {
    const { v, cv, lit, fightBack, unseen, foe, crowd } = c;
    // Owner s653 (travel-guard-fight-no-retreat): one step short of a key fight, recover up to the player's Rest Until / Recover Until marks.
    if (!foe && this.parts.keys.keyFightNext(v)) {
      this.s.keyTrip!.rested = true;
      this.s.combat.recoverBeforeFight();
    }
    // A walk into rooms that hurt starts at full HP: what the crossing may cost is counted from there (`Planner.paid`).
    if (!foe && this.crossingNext(v.room)) this.s.combat.restOver(cv, cv.maxHp - 1);
    // Leaving for the trainer with a monster here: any rest that is due comes in the next clear room.
    // Beside a Leave on Sight monster that follows, no rest takes: the run goes on, and rests once rid of it.
    const recovery = c.leaving || (!c.cornered && this.parts.flight.leaveMonster(v)) ? "no" : this.s.combat.recovery(cv);
    this.s.restBlocked = !!c.leaving && !!foe && this.s.combat.restDue(cv);
    // A heal spell needs no rest: a leader who may have to stand beside the follower casts it (`leaderStays`).
    const standing = this.s.besideFollower && !foe && this.leads(v) ? this.s.combat.standingHeal(cv) : null;
    if (standing) {
      this.s.note = this.s.combat.noteFor(standing, cv);
      const line = CombatLayer.lineFor(standing);
      return line ? this.parts.lines.command(line, v) : undefined;
    }
    // Once per visit, not per run: a loop back in its one dark room after the light burnt out lights the next (travel-next-light-same-room).
    if (v.roomDark !== true) this.s.darkLampRoom = null;
    // The order's facts for this decision (runner-defend-first-foundation): what the steps above and below act on, read once.
    const darkSelf = {
      roomDark: v.roomDark, rule: this.s.buffs.lightRule(this.s.settings, { ...v, castReady: cv.castReady }), cast: lit,
      lamp: this.s.who().lamp?.item ?? null, lampTried: this.s.darkLampRoom === v.room, lampLit: lampLitOf(v.litLight, v.inventory ?? []),
    };
    const members = (v.party?.members ?? []).filter((m) => !m.invited).length;
    // party-light-request: no light of its own for this dark room, it waits for a member's (the ask went out with the too-dark line).
    const wantsParty = wantsPartyLight(darkSelf);
    if (!wantsParty) this.s.partyLight.idle();
    const darkView = { ...darkSelf, partyLight: wantsParty ? this.s.partyLight.view(v.room, members, this.s.now(), darkSelf.lampTried) : null };
    if (!this.parts.light.carried(v)) return;
    // Out to get a light back: the dark holds nothing, unless its own light spell can answer it after all.
    const noLight = this.parts.light.needed(v, { rule: darkSelf.rule, cast: lit, restDue: recovery === "needed", partyWait: darkView.partyLight !== null }) && !lit;
    this.s.facts = {
      defend: fightBack && !c.leaving && (v.inCombat || this.parts.flight.struckByFoeHere(v) || (!!unseen && this.s.attacked)),
      dark: !noLight && darkHeld(darkView),
      recover: recovery === "needed" && !foe,
      obstacle: this.s.obstacleDue !== null,
    };
    this.s.tier = stepOrder(this.s.facts);
    if (recovery === "done" && this.s.leg === "retreat" && !this.parts.planner.plan(v.room)) return;
    // A self-cure is cast where it stands (automation-self-cure-poison): a cast needs no back-off or empty room. A held or
    // blind Cure Item is used there too (automation-cures-beyond-poison-review (b)): held, a back-off can't be walked.
    if (recovery === "needed" && (this.s.combat.cureDue(cv) || this.s.combat.standingCureDue(cv))) {
      const r = this.s.combat.recover(cv, this.s.now());
      this.s.note = this.s.combat.noteFor(r, cv);
      const line = CombatLayer.lineFor(r);
      if (line) return this.parts.lines.command(line, v);
      return;
    }
    if (recovery === "needed") {
      // Struck while it would rest and not fighting back (Don't Fight, Walk Away, or a `crowd`): a rest under attack never takes
      // (the crowd case live s605, fight-back-on-miss-live-flaky).
      const place = restPlace({
        foe: !!foe, retreating: this.s.leg === "retreat", routeLeft: this.s.index < this.s.route.length, tier: this.s.tier,
        attacked: this.s.attacked, fightBack: !!fightBack, crowd: !!crowd, lastEmpty: this.s.lastEmpty, room: v.room!,
      });
      if (place === "walkOn") return this.walk(v, "retreat");
      if (place === "flee") {
        this.s.note = "backing off: attacked while resting";
        this.parts.flight.startFlee(null, "attacked while resting");
        this.s.fleeCrowd = !!fightBack && !!crowd;
        return;
      }
      if (place === "backOff" && this.parts.flight.retreat(v.room!)) return this.walk(v, "retreat");
      if (place === "here") {
        const harm = restHarm(!!this.parts.flight.harmAt(v.room), this.s.harmRetreats);
        if (harm && this.parts.flight.leavingHarm(v.room!)) return this.walk(v, "escape");
        if (harm === "safe" && this.parts.flight.retreatToSafe(v.room)) return this.walk(v, "escape");
        if (harm && !this.parts.flight.restsAnyway(v.room)) return this.parts.lines.stop(harmStopWhy("rest"));
        const r = this.s.combat.recover(cv, this.s.now());
        if (r.kind === "stop") return this.parts.lines.stop(r.why);
        // While Resting buffs go out just before the rest (automation-rest-time-heal-spells).
        const restBuff = r.kind === "rest" && !foe ? this.s.buffs.next(this.parts.training.buffSettings(), { ...v, castReady: cv.castReady }, this.s.now(), false, true) : null;
        if (restBuff) {
          this.s.note = restBuff.note;
          return restBuff.command ? this.parts.lines.command(restBuff.command, v) : undefined;
        }
        this.s.note = this.s.combat.noteFor(r, cv);
        this.s.harmRetreats = 0;
        const line = CombatLayer.lineFor(r);
        if (line) return this.parts.lines.command(line, v);
        return;
      }
      this.s.combat.notNow();
      this.s.restBlocked = true;
    }

    // The light step (SYS-platform-beta/runner-dark-light-retry, owner s650): in a room too dark to see in, with a light rule
    // that is down, the run never moves; it casts again each round, lights a carried light once if the mana is short, else
    // stops with a plain reason. A fight came first (above); a rest the settings call for came first too (the recovery step).
    const darkStep = noLight ? null : darkHold({ ...darkView, engaged: this.s.facts.defend, restDue: recovery === "needed" });
    if (darkStep) {
      if (darkStep.kind === "stop") return this.parts.lines.stop(darkStep.why);
      this.s.note = darkStep.note;
      if (darkStep.kind === "light-item") {
        this.s.darkLampRoom = v.room;
        this.s.typed.typing(darkStep.command, () => (this.s.darkLampRoom = null));
      }
      if (darkStep.kind === "look") this.s.partyLight.looked(this.s.now());
      if (darkStep.kind === "wait") return;
      return this.parts.lines.command(darkStep.command, v);
    }
    return true;
  }

  /** Decision phase 7: the obstacle tier, the lap's coins, buffs, a timed wait, a dropped member, key-door and party holds. */
  private decideHolds(c: DecideMet): true | void {
    const { v, cv, foe, blind } = c;
    // The obstacle tier: a door, retry or refused step's chain goes on from its recorded answer once 1-3 are clear.
    if (this.s.partyDoorWait && !this.parts.doors.partyDoorHold(v)) return;
    if (this.s.obstacleDue && !this.parts.doors.obstacleStep(v)) return;

    // The lap's coins (party-coin-split): SHARE ends sneak too, so before the re-arm and the sneak.
    if (!foe && this.s.lapDone) {
      this.s.lapDone = false;
      for (const t of this.s.split.lapEnd(this.s.settings, splitView(v))) this.s.tell(t.to, t.signal);
    }
    const coins = lapCoinsStep({ foe: !!foe, share: foe ? null : this.s.split.next(this.s.settings, splitView(v)), finishing: this.s.finishing, lap: this.s.lap });
    if (coins.kind === "share") {
      this.s.note = coins.note;
      return this.parts.lines.command(coins.command, v);
    }
    if (coins.kind === "done") return this.parts.lines.stop(coins.why);

    // Buffs between fights (client-buffs): a cast ends sneak, so before the re-arm and the sneak.
    const buff = foe ? null : this.s.buffs.next(this.parts.training.buffSettings(), { ...v, castReady: cv.castReady }, this.s.now());
    if (buff) {
      this.s.note = buff.note;
      return buff.command ? this.parts.lines.command(buff.command, v) : undefined;
    }

    if (this.s.timedWait && !(this.s.leg === "retreat" && this.s.index < this.s.route.length)) {
      const left = this.s.timedWait.until - this.s.now();
      const wait = timedWaitStep({ name: this.s.timedWait.name, left, harm: left > 0 && !!this.parts.flight.harmAt(v.room) && this.s.leg !== "retreat" });
      if (wait.kind === "safe") {
        if (this.parts.flight.retreatToSafe(v.room)) return this.walk(v, "escape");
        if (!this.parts.flight.restsAnyway(v.room)) this.parts.lines.stop(harmStopWhy("wait"));
        return;
      }
      if (wait.kind === "wait") {
        this.s.note = wait.note;
        return;
      }
      this.s.timedWait = null;
      if (!this.parts.planner.plan(v.room)) return;
    }

    return this.partyHolds(v, cv, blind, !!foe);
  }

  /**
   * Leave on Sight off a lap, the monster only following (SYS-monster-movement/post-boot-follow-chance): what the party needs comes
   * before the walk on, as with the monster on Ignore. Never under the run mark. True to walk on.
   */
  private membersFirst(v: TravelView, cv: CombatView): boolean {
    const led = this.parts.partyWaits.ledNames(v).length > 0;
    if (this.s.combat.mustRun(cv) || (v.blind === true && !led)) return true;
    if (this.s.partyDoorWait && !this.parts.doors.partyDoorHold(v)) return false;
    if (!this.partyHolds(v, cv, v.blind === true, false)) return false;
    if (!led) return true;
    if (this.parts.partyFunds.fundStep(v)) return false;
    if (!this.s.safeStop) this.parts.purse.bankAskStep(v, false);
    return !this.parts.partyFunds.tripFunds(v);
  }

  /**
   * Beside a Leave on Sight monster that only follows: whether this leader takes its turn in the ordinary order, as with the monster
   * on Ignore, for a heal of its own, another foe, or a member to aid or invite. The holds come in that order too.
   */
  private leaderStays(v: TravelView, cv: CombatView, fightHeal: boolean): boolean {
    if (!this.leads(v)) return false;
    if (fightHeal || this.s.combat.standingHealDue(cv) || this.memberOut()) return true;
    if (v.party?.members.some((m) => !m.invited && m.hpPct !== null && m.hpPct <= 0)) return true;
    return v.hostile.some((m) => this.s.rules.get(m.toLowerCase()) !== "leave");
  }

  /** This character leads members, or holds for one who fell out of its party. */
  private leads(v: TravelView): boolean {
    return this.parts.partyWaits.ledNames(v).length > 0 || this.memberOut();
  }

  /** A member who fell out of the party holds the run: down, too heavy, held, left behind, or invited back. */
  private memberOut(): boolean {
    const now = this.s.now();
    return this.s.drops.members.down(now).size > 0 || this.s.drops.hold(true, now) !== null;
  }

  /** The heals, cures and invites for the party, none in a crowd. True when none is due. */
  private partyAid(v: TravelView, cv: CombatView, crowd: boolean): boolean {
    const help = crowd ? null : this.s.support.next(this.s.settings, { ...v, castReady: cv.castReady, dropped: this.s.drops.members }, { now: this.s.now(), heldHere: this.s.drops.heavyMembers.heldHere() });
    for (const t of this.s.support.takeTells()) this.s.tell(t.to, t.signal);
    const aid = aidStep({ look: this.s.support.takeLook(), help });
    if (aid.kind === "go") return true;
    this.s.note = aid.note;
    if (aid.command !== null) this.parts.lines.command(aid.command, v);
    return false;
  }

  /** The party's part of the holds: a dropped member, a key door or typed exit, the party's marks. True when nothing holds the run. */
  private partyHolds(v: TravelView, cv: CombatView, blind: boolean, foe: boolean): true | void {
    // party-rejoin-after-drop: a member our move dropped too heavy can follow again; back to the room it fell behind in.
    // automation-cures-beyond-poison-review (b): a held one too, first, when someone can free it there.
    const heavy = blind ? null : this.s.drops.heavyMembers.back(freesDropped(curesMembersHeldBlind(this.s.settings), { ...v, ma: v.ma ?? null, spells: castsHeldBlindCures(this.s.settings) ? v.spells : [] }), this.s.settings.partyWaitHp !== 0);
    // follower-left-behind-other-causes: a lost one may be coming through a key gate or a typed exit by itself; those waits come first.
    if (heavy && !((heavy.lost || heavy.near) && (this.s.keyWait || this.s.regroup))) {
      // Keep to the way it is on while that way ends in the room being tried; at its end, or once another room is to be tried, take a new one.
      const moved = this.s.deadlyMoved && this.s.leg === "rejoin" && this.s.settings.aroundDeadly;
      if (moved) this.s.deadlyMoved = false;
      const onWay = !moved && this.s.leg === "rejoin" && !!this.s.route[this.s.index] && this.s.route.at(-1)?.to === heavy.room &&
        !((heavy.lost || heavy.near) && !heavy.yes?.deadly && this.parts.partyWaits.deadlyWay(this.s.route.slice(this.s.index)));
      if (onWay || this.parts.partyWaits.headBack(v, heavy)) {
        this.s.skipNote = null; // says whom it goes back for
        return this.walk(v);
      }
      if (!heavy.held || !this.s.running) return;
    }
    if (!blind) this.parts.partyWaits.freshenAsk(v);

    // nav-key-door-party: past a key gate, the members come through on their own; hold here until each one has.
    const regroup = this.parts.partyWaits.regroupHold(v);
    if (regroup) return;
    const keyWait = this.parts.partyWaits.keyDoorWait(v);
    if (keyWait) {
      if (this.s.running) this.s.note = keyWait;
      return;
    }

    // Blind holds the run in place like a party hold (owner s648), so the party is told to wait too.
    const now = this.s.now();
    const down = this.s.drops.members.down(now);
    const members = { ...v, downed: this.s.downs.update(this.s.settings, v.party, down), dropped: down, heavy: this.s.drops.hold(this.s.settings.partyWaitHp !== 0, now), topUps: this.s.rests.update(v.party, v.partyResumes, now) };
    let hold = blind ? BLIND_NOTE : partyHold(this.s.settings, members, now);
    // Nobody rests beside a monster that follows and isn't fought: past the cap only a member who can't come holds the run.
    const { partyWaitHp } = this.s.settings;
    const cannotCome = blind || !this.s.besideFollower ? hold : partyHold({ ...this.s.settings, partyWaitHp: Math.min(1, partyWaitHp), partyWaitMana: 0, partyWaitResting: false }, { ...members, partyWaits: {} }, now);
    // It may come in a moment after the party, so a room without it does not start the wait anew until it is lost.
    const beside = blind || this.s.besideFollower;
    if (beside) this.s.followerGoneAt = null;
    const lost = !beside && now - (this.s.followerGoneAt ??= now) >= FOLLOWER_LOST_MS;
    if (hold === null || lost || (beside && cannotCome !== null)) this.s.restHoldAt = null;
    else if (beside && now - (this.s.restHoldAt ??= now) >= FOLLOWED_REST_WAIT_MS) hold = null;
    this.s.rests.held(hold);
    const holdTell = this.s.holdSignal.next(this.s.settings, v.party, hold !== null);
    if (holdTell) this.s.tell(holdTell.to, holdTell.signal);
    const held = holdStep({ hold, look: blind ? this.s.blindWatch.relook(this.s.now()) : null, busy: v.inCombat || foe || v.hostile.length > 0 || this.s.besideFollower });
    if (held.kind === "look") {
      this.s.note = held.note;
      return this.parts.lines.command(held.command, v);
    }
    if (held.kind === "hold") {
      // Beside a follower the steps before this one were passed over (`membersFirst`): a member down or held is helped here.
      if (this.s.besideFollower && !this.partyAid(v, cv, false)) return;
      this.s.note = held.note;
      // The party waits, so top up while it does (SYS-platform-beta/party-wait-rests); fights, and anything hostile here, come first.
      const idle = held.rest ? this.s.combat.idleRest(cv) : null;
      if (idle) {
        this.s.note = `${held.note}; ${this.s.combat.noteFor(idle, cv)}`;
        const line = CombatLayer.lineFor(idle);
        if (line) return this.parts.lines.command(line, v);
      }
      return;
    }
    this.s.combat.idleDone();
    // Back with the member (or the wait for its join is over): on with the loop or the trip from here.
    if (this.s.leg === "rejoin" && !this.parts.planner.plan(v.room!)) return;
    return true;
  }

  /** Decision phase 8: errands (funds, the bank, a shop, a buy, a key, a member's or own training trip). */
  private decideErrands(c: DecideMet): true | void {
    const { v, foe } = c;
    if (this.s.deadlyMoved && !this.parts.ways.replanDeadly(v.room!)) return;
    if (!foe && this.parts.partyFunds.fundStep(v)) return;
    if (!foe && !v.inCombat && !this.parts.light.step(v)) return;
    if (this.s.safeStop) {
      if (this.s.leg === "safe" && this.s.index >= this.s.route.length) return this.parts.lines.stop(this.s.safeStop.why);
      return true;
    }
    this.parts.purse.bankAskStep(v, !!foe && !c.leaving); // the errands' turn: the foe here is left standing
    if (this.parts.purse.wantsBank(v) && !this.parts.purse.headToBank(v)) return;
    if (this.parts.purse.wantsTopUp(v)) this.parts.purse.headToBank(v, { copper: this.parts.purse.floatCopper() - copperOf(v.purse), why: "float" });
    if (this.parts.shops.wantsTrade(v)) this.parts.shops.headToTrade(v);
    if (this.s.leg === "trade" && this.s.index >= this.s.route.length && this.s.tradeTrip) {
      this.s.tradeTrip.lines ??= this.parts.shops.tradeLines(v, v.room!);
      // With no line left: read what is carried (the client knows it only from a listing), then back to the loop.
      return this.parts.purse.errandLine(tradeArrival(this.s.tradeTrip.lines.shift()));
    }
    if (this.s.leg === "bank" && this.s.index >= this.s.route.length && this.s.bankTrip) {
      const copper = copperOf(v.purse);
      this.s.bankTrip.sent = copper;
      const step = bankArrival({ copper, withdraw: this.s.bankTrip.withdraw, float: this.parts.purse.floatCopper(), member: this.s.bankTrip.member });
      switch (step.kind) {
        case "party":
          this.s.bankTrip = null;
          this.s.fundDue = "bank";
          this.parts.planner.plan(v.room!);
          return;
        case "line":
          this.s.bookSeen = v.bankDeposit?.count ?? 0;
          return this.parts.purse.errandLine(step);
        case "none":
          this.s.bankTrip = null;
          this.s.note = step.note;
          if (step.memberBank) {
            // party-member-bank-request: the trip was a member's, so the members bank here (`needs.deposit`) all the same.
            this.s.fundDue = "bank";
            this.s.fundDeposit = true;
            this.s.drops.bankHost.served(this.s.now());
          }
          this.parts.planner.plan(v.room!);
          return;
        case "deposit":
          return this.parts.purse.errandLine(step);
      }
    }
    if (this.s.leg === "shop" && this.s.index >= this.s.route.length && this.s.shopFirst) {
      // party-key-items-trip-shop-detour: in the shop; the trip plans its way again and its round asks here (`tripFunds`).
      for (const k of this.s.shopFirst.exits) this.s.avoidExits.delete(k);
      this.s.shopFirst = null;
      this.s.tripAsked = null;
      if (!this.parts.planner.plan(v.room!)) return;
      if (!this.parts.partyFunds.tripFunds(v)) this.walk(v);
      return;
    }
    if (this.s.leg === "buy" && this.s.index >= this.s.route.length && this.s.buyTrip?.party) {
      // party-key-items: the members buy here; the next decision asks them, standing in the shop.
      this.s.buyTrip = null;
      this.s.fundDue = "shop";
      this.parts.planner.plan(v.room!);
      return;
    }
    if (this.s.leg === "buy" && this.s.index >= this.s.route.length && this.s.buyTrip) {
      const trip = this.s.buyTrip;
      const step = buyArrival({ item: trip.item, fits: this.parts.shops.buyFits(v, trip.item), pickupLimit: this.s.settings.pickupLimit, kit: !!trip.kit, overLimit: this.s.settings.overLimit });
      if (step.kind !== "buy") this.s.buyTrip = null;
      if (step.kind === "stop") return this.parts.lines.stop(step.why);
      if (step.kind === "skip") {
        this.s.kitDone.add(trip.item.toLowerCase());
        this.s.note = step.note;
        this.parts.planner.plan(v.room!);
        return;
      }
      this.s.keysBought.add(trip.lap?.mark ?? trip.item.toLowerCase());
      return this.parts.purse.errandLine(step);
    }
    if (this.parts.keys.keyDue() && this.parts.keys.keyStep(v)) return;
    // A member's trip to the trainer (party-level-trip): the leader takes it, the member pays; own training follows own settings.
    const tv = trainView(v);
    this.s.host.observe(this.s.settings, tv, this.s.now());
    if (this.s.target.kind === "loop" && !this.s.trainTrip && !this.s.bankTrip) {
      const ask = this.s.host.peek(tv);
      if (ask && !this.parts.training.headToMember(v)) return;
    }
    if (this.parts.training.wantsTraining(v) && !this.parts.training.headToTrainer(v)) return;
    if (this.parts.shops.wantsKit(v) && this.parts.shops.kitStep(v)) return;
    if (this.s.leg === "train" && this.s.index >= this.s.route.length && this.s.trainTrip?.member) {
      const step = this.s.host.arrive(tv, this.s.now());
      this.s.note = step.note;
      if (step.tell) this.s.tell(step.tell.to, step.tell.signal);
      if (step.line) return this.parts.lines.command(step.line, v);
      if (step.done) {
        this.s.trainTrip = null;
        this.parts.planner.plan(v.room!);
      }
      return;
    }
    if (this.s.leg === "train" && this.s.index >= this.s.route.length && this.s.trainTrip) return this.parts.purse.errandLine(TRAIN_LINE);
    return true;
  }

  /** Decision phase 9: re-arm, sneak, the trip's funds, then the step on. */
  private decideWalkOn(c: DecideMet): void {
    const { v, foe } = c;
    if (!foe && this.emptyLapWait(v)) return;

    // Re-arm before sneaking (a wield ends sneak): the backstab weapon, then a shield taken off for a two-hander back on.
    const backstab = this.s.stealth.backstabWanted(this.s.settings, v);
    if (backstab) {
      const arm = this.s.backstabArm.step(this.s.settings.backstabWeapon, v);
      if (arm) return this.parts.fight.armStep(arm, v);
    }
    // With a backstab weapon to walk in with, that is the weapon between fights: "restore" would wield the old one back and
    // the backstab arm above take it off again, a wield each decision. Only a shield taken off goes back on.
    const bsHeld = backstab && !!this.s.settings.backstabWeapon.trim() && !this.s.backstabArm.without(this.s.settings.backstabWeapon);
    const restore = this.s.settings.afterFight === "restore" && !bsHeld;
    const shield = restore ? this.s.weapons.afterFight(v) : this.s.weapons.restore(v);
    if (shield) return this.parts.fight.armStep(shield, v);

    // Not with something hostile here (even one we walk past): the move is the escape, a sneak only costs a turn.
    if (this.s.stealth.sneakNow(this.s.settings, v, this.s.now())) {
      this.s.note = "sneaking";
      return this.parts.lines.command("sneak", v);
    }

    if (!foe && this.parts.partyFunds.tripFunds(v)) return;
    this.walk(v);
  }

  /**
   * After a lap that showed no monster (a dark room lists none: a lap that left one unseen doesn't count, loop-waits-in-the-dark): in a spawn room on the loop, wait there until one shows or `spawnWaitMs` is up, then
   * walk the lap again. Outside a spawn room the walk goes on to the next one. True while it waits.
   */
  private emptyLapWait(v: TravelView): boolean {
    const loop = this.s.leg === "loop" && this.s.target.kind === "loop" ? this.s.target : null;
    const room = v.room!;
    // Not beside one that followed in: walking on may lose it. The lap stays empty, so the next spawn room is waited in.
    if (v.monsters.length > 0 && !this.parts.flight.othersHere(v)) return false;
    const step = emptyLapStep({
      emptyLap: this.s.emptyLap && !!loop && v.roomDark !== true, room, monsters: v.monsters.length, wait: this.s.emptyWait, now: this.s.now(),
      spawnWaitMs: loop && this.s.emptyLap && !this.s.emptyWait && v.monsters.length === 0 ? loop.spawnWait?.(room) : undefined,
    });
    if (step.kind === "go") return false;
    if (step.kind === "clear") {
      this.s.emptyLap = false;
      this.s.emptyWait = null;
      return false;
    }
    this.s.emptyWait = step.wait;
    this.s.note = step.note;
    return true;
  }

  /**
   * The Heal Items / Cure Items stock words ("Low on X", "Out of uses: Y"; `itemStock`) in place of "walking the loop"
   * (owner s685, option 1: the run's note, no new line): from each lap's start until another note takes the slot (a fight, a
   * rest), then again at the next lap while still true. Null when there is nothing to say.
   */
  private stockNote(v: TravelView): string | null {
    if (this.s.stockGone === this.s.lap) return null;
    const seen = new Set<string>();
    const list = [...this.s.settings.healItems, ...this.s.settings.cureItems].filter((n) => { const key = n.trim().toLowerCase(); return key !== "" && !seen.has(key) && !!seen.add(key); });
    const words = itemStock(list, v, this.s.who().keptItems).join("; ");
    if (!words) return null;
    if (this.s.stockLap === this.s.lap && this.s.note !== words) {
      this.s.stockGone = this.s.lap; // something else was said since: the next lap says it again
      return null;
    }
    this.s.stockLap = this.s.lap;
    return words;
  }

  private walk(v: TravelView, kind: StepKind = "move", gather = kind !== "escape"): void {
    // A chain still open goes first, on an escape walk too (Don't Fight, Walk Away's back-off is the chain's answer to blows; a
    // fighting run outnumbered, or facing what nothing it hits hurts, was just refused that move, so sending it again is no way
    // out: soak-planner-move-burst-throttled). A flight by another exit has no chain to run: `obstacleStep` drops one whose step
    // is not the step ahead and the walk goes on (travel-survivors-left: the same check stood here too, and told nothing apart).
    if (this.s.obstacleDue && (kind === "escape" || may(this.s.tier, "obstacle")) && !this.parts.doors.obstacleStep(v, kind === "escape")) return;
    // The order holds this step: a higher tier is due, and its own step has said why (the note stays).
    if (!may(this.s.tier, kind)) return;
    // Back at the last empty room with HP already above the rest mark: carry on from here.
    if (!this.s.route[this.s.index] && this.s.leg === "retreat" && !this.parts.planner.plan(v.room!)) return;
    const step = this.s.route[this.s.index];
    if (!step) return;
    if (step.from !== v.room) {
      this.parts.planner.surprise(v.room!, "you're not on the route");
      return;
    }
    if (this.parts.lines.heldNow()) {
      this.s.note = HELD_NOTE;
      return;
    }
    if (kind === "move" && step.behind && this.s.leg === "loop" && v.monsters.length === 0 && this.s.route[this.s.index - 1] !== step.behind[step.behind.length - 1]) {
      // The rooms behind a boss room's lever (`skipBoss.ts` leverCut, skip-boss-through-room-lever): the lever works only with no
      // monster here, so the stretch is walked on a lap that finds the room clear, and taken out again when the lap ends
      // (`planner.advance`). With the boss standing, Leave on Sight has left by this step already.
      this.s.route = [...this.s.route.slice(0, this.s.index), ...step.behind, ...this.s.route.slice(this.s.index)];
      return this.walk(v, kind, gather);
    }
    const damage = stepDamage(this.s.graph, step, this.s.who());
    // A fall that can kill even at full health: a confirmed drop rests to full and goes (owner s585, `OneWay.lethal`); any
    // other such move can't be made safe by resting, so the run stops rather than rest for ever.
    const lethal = damage > 0 && v.maxHp > 0 && damage >= v.maxHp;
    if (lethal && step.kind !== "drop") return this.parts.lines.stop(`Stopped: ${step.command} could take ${damage} HP, which would kill you even at full health.`);
    if (damage && v.maxHp > 0 && (lethal ? v.hp < v.maxHp : v.hp <= damage)) {
      // A move that hurts on the way (a cast fall): rest until it can't kill, then take it. Not where the room hurts too.
      const harm = this.parts.flight.harmAt(v.room);
      if (this.s.leaveNow) return this.parts.lines.stop(`Stopped: ${step.command} could take ${damage} HP, which could kill you.`);
      if (harm && !this.parts.flight.restsAnyway(v.room)) return this.parts.lines.stop(`Stopped: ${step.command} could take ${damage} HP and this room hurts, so no resting first.`);
      this.s.note = `resting before ${step.command} (up to ${damage} HP)`;
      if (v.resting) {
        this.s.restsBeforeHurt = 0;
        return;
      }
      const sick = this.s.combat.sickWait(v, this.s.now());
      if (sick === "fresh") this.s.restsBeforeHurt = 0;
      if (sick) {
        this.s.note = `too sick to rest before ${step.command}: waiting`;
        return;
      }
      if (++this.s.restsBeforeHurt > MAX_TRIES) return this.parts.lines.stop("Stopped: rest didn't take.");
      return this.parts.lines.command("rest", v);
    }
    this.s.restsBeforeHurt = 0;
    const toll = stepToll(this.s.graph, step);
    if (toll > 0 && v.purse && copperOf(v.purse) < toll) {
      // A move the purse can't pay is refused by the game: stop before sending it (nav-toll-topup-skipped).
      return this.parts.lines.stop(`Stopped: you can't pay the ${toll / 100} gold toll ahead and no bank trip covered it.`);
    }
    if (step.to === step.from && step.clear && v.monsters.length > 0) {
      // The lever's script refuses while any monster is here (`nomonsters`, nav-lever-nomonsters-refused): the runner fights only
      // as set, so a monster still here when the step comes up is one it won't clear. Stop as a refused command move does (s264).
      return this.parts.lines.stop(crowdedStop(step.command));
    }
    if (step.to === step.from) {
      // A room action on a loop ("push stone", "disarm trap nw"): the room stays put, so it is a command, not a move.
      this.s.note = step.command;
      const pull = chanceLever(this.s.graph, step, this.s.who()) !== null;
      this.s.pending = { kind: "answer", at: this.s.now(), line: this.parts.lines.sendLine(step.command), ...(pull ? { heard: this.s.heard, then: "pulled" } : { then: "advance" }) };
      return;
    }
    // A heal or cure item was used since the last `i`: list it at the lap's start, so the stock words count what is in hand (once a lap).
    if (this.s.leg === "loop" && this.s.index === 0 && this.s.stockListLap !== this.s.lap && this.s.combat.items.listingDue(v)) {
      this.s.stockListLap = this.s.lap;
      this.s.note = "checking your items";
      return this.parts.lines.command(READ_PACK, v);
    }
    const skipped = this.s.skipNote && this.s.now() < this.s.skipNote.until ? this.s.skipNote.text : null;
    if (!skipped) this.s.skipNote = null;
    if (skipped) this.s.note = skipped;
    else if (this.s.note !== "backing off to rest") this.s.note = this.parts.ways.backThroughDeadly() ? BACK_THROUGH_NOTE : this.s.leg === "loop" ? this.stockNote(v) ?? "walking the loop" : this.s.leg === "train" ? (this.s.trainTrip?.member ? `taking ${this.s.trainTrip.member} to the trainer` : "heading to the trainer") : this.s.leg === "bank" ? (this.s.bankTrip?.member ? `heading to the bank for ${this.s.bankTrip.member}` : "heading to the bank") : this.s.leg === "rejoin" ? `going back for ${this.s.rejoinFor}` : this.s.leg === "key" && this.s.keyTrip ? this.s.keyTrip.note : this.s.leg === "shop" && this.s.shopFirst ? this.s.shopFirst.note : this.s.leg === "safe" ? SAFE_STOP_NOTE : this.s.leg === "trade" ? (this.s.light.buy ? `heading to buy a ${this.s.light.buy.item}` : "heading to the shop") : this.s.leg === "buy" && this.s.buyTrip?.note ? this.s.buyTrip.note : "walking";
    // The danger ahead goes on the status line as its own item (`TravelStatus.danger`), never in the note, where a long room
    // name hid it behind "+2 More" (nav-route-lethal-warn-placement, owner s775 "Plan card + short line").
    this.s.walkDanger = null;
    if (this.s.dangerAhead && this.s.leg !== "loop" && this.s.leg !== "retreat" && this.s.route.slice(this.s.index).some((s) => this.s.danger.rooms.has(s.to))) {
      this.s.walkDanger = { room: this.s.dangerAhead.room, why: this.s.dangerAhead.why };
    } else if (this.s.danger.lethal?.size && this.s.leg !== "loop" && this.s.leg !== "retreat") {
      // nav-route-lake-squid-lethal (owner s775, "Warn only"): the route is never changed for a one-round lethal room; the
      // line names the next one ahead, from the trip's start, so each is warned of before the run walks in.
      const next = this.s.route.slice(this.s.index).find((s) => this.s.danger.lethal!.has(s.to));
      if (next) this.s.walkDanger = { room: this.s.graph.rooms.get(next.to)?.name ?? next.to, why: this.s.danger.lethal.get(next.to) ?? "", lethal: true };
    }
    if (this.parts.search.trapPrep(step, v)) return;
    // The exit line shows the door shut: open it first, as a player would, rather than walk into it (travel-door-state-aware).
    const verbs = this.s.door?.key === stepKey(step) ? null : this.parts.doors.doorVerbsOf(step);
    if (verbs && exitShownClosed(v.exits, step.command)) {
      this.parts.doors.workDoor(v, step, verbs, { state: "closed" });
      return;
    }
    if (this.parts.doors.refusedAgain(step)) return;
    const led = this.parts.lines.commandGate(step) ? this.parts.partyWaits.ledNames(v) : [];
    if (led.length && gather && !this.parts.partyWaits.gathered(v, step, led)) return;
    // A Step Back leaves at once and asked nobody (`decideLeave`), so there is nobody to hold for on the other side.
    this.s.exitParty = led.length && !this.s.leaveNow ? { step, names: led } : null;
    this.s.pending = { kind: "move", step, at: this.s.now(), line: this.parts.lines.sendLine(step.command, true), heard: this.s.heard, hp: v.hp };
    if (this.s.trap?.spent) this.s.note += " (the trap wasn't disarmed)";
  }
}
