/** Travel runner: the answer to the last line, whether a move landed, and what a refusal means. */

import { READ_PACK } from "../../automation/readPack.js";
import { ExitCallBack, ExitRegroup } from "../../automation/partyExit.js";
import { doorAnswer, type DoorAnswer } from "../doorState.js";
import { MAX_CHANCE_TRIES, stepKey, type RouteStep } from "../route.js";
import { chanceLever } from "../routeLevers.js";
import { dropOf, jumpMissOf } from "../routeJumps.js";
import { stillInFlight } from "../moveInFlight.js";
import { exitLands } from "../../model/stream/room-graph.js";
import { stepExit } from "../stepCost.js";
import { foundExitDirection } from "../searchFinds.js";
import { ANSWER_TIMEOUT_MS, LATE_SIGN_MS, DROP_WAIT_MS, MAX_JUMP_MISSES, MAX_TRIES, BASHES_BEFORE_DETOUR, keyedGate, missedStop } from "./limits.js";
import type { TravelView, Pending } from "./types.js";
import type { TravelState } from "./state.js";
import type { Parts } from "./parts.js";

export class Answers {
  constructor(
    private readonly s: TravelState,
    private readonly parts: Pick<Parts, "lines" | "ways" | "planner" | "purse" | "shops" | "training" | "partyWaits" | "search" | "doors">,
  ) {}

  /**
   * A move is on its way and the game has not said where it ended: no escape is typed yet (SYS-platform-beta/travel-escape-move-in-flight).
   * Typed from the room last shown, it runs in the next one, is refused there, and the run flees the wrong way. The one rule
   * for every flight, for the run's own move and a line of the player's that can move them. `settle` ends the wait: the
   * landing, the refusal, a silent landing's look or line, a drop's fall, or ANSWER_TIMEOUT_MS. Nothing is on its way = false
   * in the same update, so waiting never costs a round then.
   */
  moveUnanswered(v: TravelView): boolean {
    if (this.s.pause.moving(v.linesDone, this.s.now())) return true;
    const p = this.s.pending;
    if (p?.kind !== "move") return false;
    if (v.linesDone < p.line) return true;
    if (v.room === p.step.from) return this.parts.lines.saidLanded(v, p) || this.looksFirst(v, p);
    // In a moving room before its fall, or shown a spell gate's room and moved on from it.
    return v.room === dropOf(this.s.graph, p.step, this.s.who())?.exit.destKey || v.room === this.silentGate(p.step);
  }

  /**
   * The run before this one stopped with a move on its way (`TravelState.after`): the same rule, before the first plan, so the new
   * run starts in the room the answer shows (`stillInFlight`).
   */
  beforeUnanswered(v: TravelView): boolean {
    const m = this.s.after;
    if (!m) return false;
    if (stillInFlight(m, v.room, v.linesDone, this.s.now())) return true;
    this.s.after = null;
    return false;
  }

  /** Still in the room a move left, and the screen can't tell a refusal from a silent landing or a wrong room: look once. */
  private looksFirst(v: TravelView, p: Extract<Pending, { kind: "move" }>): boolean {
    const gate = this.parts.lines.commandGate(p.step);
    if (!p.looked && gate && (!gate.said || jumpMissOf(this.s.graph, p.step))) return true;
    return this.s.startUnproven && !p.step.probe && p.heard !== undefined && this.parts.lines.saidNoExit(v, p.heard) && !this.parts.doors.chainLeft(p.step);
  }

  /** The room a spell gate shows before it moves the player on silently to the step's landing; null for any other step. */
  private silentGate(step: RouteStep): string | null {
    const gate = this.s.graph.rooms.get(step.from)?.exits.find((e) => e.gate?.k === "spell" && exitLands(e) === step.to);
    return gate && gate.destKey !== step.to ? gate.destKey : null;
  }

  /** Whether the last line has finished; on a move, whether it arrived. False = keep waiting (or stopped). */
  settle(v: TravelView): boolean {
    const p = this.s.pending!;
    if (v.linesDone < p.line) {
      if (this.s.now() - p.at >= ANSWER_TIMEOUT_MS) this.parts.lines.stop("Stopped: the game didn't answer.");
      return false;
    }
    this.s.pending = null;
    if (p.kind === "answer") {
      if (p.then === "trap") {
        if (this.parts.search.trapAnswered(v, p)) return this.s.running && this.s.pending === null;
      } else if (p.then === "retry") {
        // Recorded, not sent: the obstacle tier sends the move again once a fight, the light hold or a rest is done.
        const step = this.s.route[this.s.index];
        if (step && step.from === v.room) this.s.obstacleDue = { key: stepKey(step), kind: "retry", line: this.s.lastSentLine };
        // the found-an-exit line (role foundExit; search.ts): no wait before the move through.
        if (p.heard !== undefined && this.parts.lines.linesSince(v, p.heard).some((l) => foundExitDirection(l) !== null)) {
          if (this.s.searchOn) this.s.searchOn.next = 0;
          // party-search-assist: its own find ends the members' searches now, not when it has walked on.
          this.parts.search.endPartySearch();
        }
      } else if (p.then === "door") {
        const step = this.s.route[this.s.index];
        const verbs = step && step.from === v.room ? this.parts.doors.doorVerbsOf(step) : null;
        if (step && verbs) this.s.obstacleDue = { key: stepKey(step), kind: "door", line: this.s.lastSentLine, answer: doorAnswer(this.parts.lines.linesSince(v, p.heard ?? 0)) };
      }
      else if (p.then === "advance" && v.room === this.s.at) this.parts.planner.advance(v.room!);
      else if (p.then === "pulled") this.pulled(v, p.heard ?? 0);
      else if (p.then === "trained") this.parts.training.trained(v);
      else if (p.then === "banked") this.parts.purse.banked(v);
      else if (p.then === "bookRead") this.parts.purse.bookRead(v);
      else if (p.then === "withdrawn") this.parts.purse.withdrawn(v);
      else if (p.then === "statsOpened") this.parts.training.statsOpened(v);
      else if (p.then === "buyLooked") this.s.pending = { kind: "answer", at: this.s.now(), line: this.parts.lines.sendLine(READ_PACK), then: "bought" };
      else if (p.then === "bought") this.parts.shops.bought();
      else if (p.then === "tradeLooked") this.parts.shops.tradeBack(v);
      return this.s.running && this.s.pending === null;
    }
    // A plain script teleport (`use chime`) shows no room: its own line is the sign it landed (nav-chime-silent-landing).
    if (v.room === p.step.from && this.parts.lines.saidLanded(v, p)) {
      this.s.landed = { shown: v.room, at: p.step.to };
      v = { ...v, room: p.step.to };
    }
    // A command move whose script says nothing to the typist after a silent teleport (nav-silent-command-unread): the
    // screen can't tell a landing from a refusal, so look once, as a player would; the game's answer places us.
    // A missed jump (owner s637) runs its block's silent teleport to the street underneath: look too, and re-plan from where it lands.
    if (v.room === p.step.from && !p.looked && this.parts.lines.commandGate(p.step) && (!this.parts.lines.commandGate(p.step)!.said || jumpMissOf(this.s.graph, p.step))) {
      this.s.pending = { ...p, looked: true, at: this.s.now(), line: this.parts.lines.sendLine("look") };
      return false;
    }
    if (this.falling(v, p)) return false;
    // SYS-platform-beta/client-stale-room-after-death: the run's first move, and the game knows no such exit: the room it was planned
    // from may be the wrong one, so look once, as a player would. The same room again: refused, as below; another: planned from there.
    // An exit still to be worked (hidden, a lever's) answers the same way in the right room: its own work comes first.
    if (v.room === p.step.from && this.s.startUnproven && !p.step.probe && p.heard !== undefined && this.parts.lines.saidNoExit(v, p.heard) &&
      !this.parts.doors.chainLeft(p.step)) {
      this.s.startUnproven = false;
      this.s.pending = { ...p, looked: true, at: this.s.now(), line: this.parts.lines.sendLine("look") };
      return false;
    }
    // The move's line has run: still here means it was refused.
    if (v.room === p.step.from) {
      // Read now, acted on at the obstacle tier (`obstacleStep`): the lines after it may be a fight's.
      const rec = {
        held: p.heard !== undefined && this.parts.lines.heldAnswer(v, p.heard, p.hp),
        answer: p.heard === undefined ? ({ state: "unknown" } as DoorAnswer) : doorAnswer(this.parts.lines.linesSince(v, p.heard)),
      };
      if (this.s.leaveNow && !p.step.probe && (rec.held || !this.parts.doors.chainLeft(p.step))) {
        this.parts.lines.stop("Stopped: the game didn't let you step back.");
        return false;
      }
      if (!rec.held) {
        const prev = this.s.refusedMove;
        const key = stepKey(p.step);
        this.s.refusedMove = { key, line: this.s.lastSentLine, at: this.s.now(), repeats: prev?.key === key && prev.resent ? prev.repeats + 1 : 0 };
      }
      // A probe, a hold or a step with no obstacle work left is no chain: re-plan or wait at once, as before.
      if (p.step.probe || rec.held || !this.parts.doors.chainLeft(p.step)) return this.refused(v, p.step, rec);
      this.s.obstacleDue = { key: stepKey(p.step), kind: "refused", line: this.s.lastSentLine, ...rec };
      return true;
    }
    // A spell gate that teleports shows its own room and moves the player on silently: the step's landing is where we are.
    if (v.room && v.room === this.silentGate(p.step)) {
      this.s.landed = { shown: v.room, at: p.step.to };
      v = { ...v, room: p.step.to };
    }
    this.s.at = v.room;
    this.s.startUnproven = false;
    this.s.recounted = null;
    this.s.held = null;
    this.s.struckStays = 0;
    this.s.retryCount = 0;
    this.s.door = null;
    this.s.searchOn = null;
    if (this.s.doorBackOff && this.s.doorBackOff.room === v.room && this.s.now() < this.s.doorBackOff.until) {
      this.s.retryCount = this.s.doorBackOff.tries;
      this.s.door = this.s.doorBackOff.door;
    }
    if (this.s.doorBackOff?.room === v.room) this.s.doorBackOff = null;
    this.s.trap = null;
    const passed = stepExit(this.s.graph, p.step);
    const keyGate = v.room === p.step.to && passed?.gate?.k === "key" ? passed.gate : null;
    if (keyGate) this.s.keyPassed = keyGate.item;
    if (v.room === p.step.to && passed && keyedGate(passed.gate)) this.parts.partyWaits.waitThroughExit(v, `the key door ${passed.direction.toLowerCase()}`);
    // party-typed-exits: a typed text exit leaves a follower behind by the same trail rule (s639), its follow unbroken.
    else if (v.room === p.step.to && passed?.gate?.k === "text" && !this.parts.lines.commandGate(p.step)) this.parts.partyWaits.waitThroughExit(v, `"${p.step.command}"`, new ExitCallBack(p.step.from, p.step.to));
    this.s.stealth.arrived();
    // A pile whose `get`s ran out of tries on an earlier lap, unchanged, is left (automation-get-spam-hour).
    const leftPile = this.s.pickups.newRoom(v, this.s.tries.coins >= MAX_TRIES);
    this.s.relooked = null;
    if (v.room !== p.step.to && jumpMissOf(this.s.graph, p.step) && ++this.s.jumpMisses >= MAX_JUMP_MISSES) {
      this.parts.lines.stop(`Stopped: missed the jump ${this.s.jumpMisses} times.`);
      return false;
    }
    const left = this.s.exitParty?.step === p.step ? this.s.exitParty.names : [];
    this.s.exitParty = null;
    this.s.exitAsked = null;
    if (v.room !== p.step.to && left.length) {
      // The script sent the leader elsewhere: the party is disbanded and can't follow there, so the run never walks on without it.
      this.parts.lines.stop(`Stopped: "${p.step.command}" led somewhere else, and ${left.join(", ")} stayed behind.`);
      return false;
    }
    if (v.room !== p.step.to) return this.parts.planner.surprise(v.room!, "that move went somewhere off the route");
    this.s.replans = 0;
    this.s.tries.coins = leftPile ? MAX_TRIES : 0;
    if (p.step.probe) {
      // The door a lever toggles stood open (nav-remote-door-toggles): on past the lever legs, after the move through it.
      const through = this.s.route.findIndex((s, i) => i > this.s.index && !s.probe && s.from === p.step.from && s.to === p.step.to);
      if (through < 0) return this.parts.planner.surprise(v.room!, "the door stood open, and the route had no way on from it");
      this.s.index = through;
    }
    if (keyGate && this.s.target.kind === "loop") {
      // The client reads what is carried only from a listing: list it, as a player would, so the lap's end sees whether the
      // exit took the item (a one-use room ticket) and buys another first (key-item-auto-buy-loops).
      this.s.pending = { kind: "answer", at: this.s.now(), line: this.parts.lines.sendLine(READ_PACK), then: "advance" };
      return false;
    }
    if (left.length) {
      this.s.regroup = { room: v.room!, step: p.step, group: new ExitRegroup(left, p.step.command, this.s.now(), this.s.landed !== null) };
      return this.s.running;
    }
    this.parts.planner.advance(v.room!);
    return this.s.running;
  }

  /**
   * A one-way drop (`kind: "drop"`, nav-drift-fall-as-move) between its move and its landing: true while the runner waits.
   * The move shows the moving room (the Dark Hole, too dark to see in); its spell drops the player on a later MEDIUM tick
   * and shows no room, only the line after its teleport (`Drop.said`, line 1). So the
   * runner waits there for that line (or `DROP_WAIT_MS`), then looks once, as a player would: the answer places us.
   */
  private falling(v: TravelView, p: Extract<Pending, { kind: "move" }>): boolean {
    const drop = dropOf(this.s.graph, p.step, this.s.who());
    if (!drop || v.room !== drop.exit.destKey) return false;
    const now = this.s.now();
    if (p.looked) {
      // Looked and still in the moving room: the fall hasn't come. Wait on, unless the wait is over.
      if (now - (p.sent ?? p.at) >= DROP_WAIT_MS) {
        this.parts.lines.stop(`Stopped: the drop through ${drop.what} didn't happen.`);
        return true;
      }
      this.s.pending = { ...p, looked: false, heard: v.heardCount ?? 0 };
      return true;
    }
    const sent = p.sent ?? p.at;
    const fell = drop.said ? this.parts.lines.heardSince(v, p.heard, drop.said) : false;
    if (fell || now - sent >= DROP_WAIT_MS) {
      this.s.note = `landed from ${drop.what}: looking`;
      this.s.pending = { ...p, sent, looked: true, at: now, line: this.parts.lines.sendLine("look") };
      return true;
    }
    this.s.note = `waiting to fall through ${drop.what}`;
    this.s.pending = { ...p, sent };
    return true;
  }

  /**
   * A moving room's spell moved us with no room shown (nav-desert-sinkhole-no-route: the Scorching Desert's sinkhole, 1 cast
   * in 101, lands in one of 242 Limestone Caverns rooms): its own line (`DriftRule.said`) is the sign. The move in hand is
   * dropped (its answer came from somewhere else) and the runner looks, as a player would: the room shown places us, and
   * the off-route check re-plans from there. True while the look is out. A planned drop's own wait (`falling`) reads its line.
   * A late move's line (the sandstorm's, `DriftRule.lateSaid`) counts for `LATE_SIGN_MS` after we left its room.
   */
  swept(v: TravelView, heard: number): boolean {
    const now = this.s.now();
    if (v.room && v.room !== this.s.sweptRoom) {
      if (this.s.sweptRoom) this.s.roomsLeft.push({ room: this.s.sweptRoom, at: now });
      this.s.sweptRoom = v.room;
    }
    this.s.roomsLeft = this.s.roomsLeft.filter((x) => now - x.at < LATE_SIGN_MS && x.room !== v.room);
    if (this.s.sweptLook) {
      if (v.room === this.s.sweptLook.from && this.s.now() - this.s.sweptLook.at < ANSWER_TIMEOUT_MS) {
        this.s.note = "moved off the route: looking";
        return true;
      }
      this.s.sweptLook = null;
      return false;
    }
    if (!v.room || !this.s.running) return false;
    // A late move (nav-desert-sandstorm-recast-move) shows after a spell cast in a room we may have walked on from.
    const signs = [
      ...(this.s.graph.rooms.get(v.room)?.drift?.rules ?? []).flatMap((r) => [r.said, r.lateSaid]),
      ...this.s.roomsLeft.flatMap((x) => (this.s.graph.rooms.get(x.room)?.drift?.rules ?? []).map((r) => r.lateSaid)),
    ].filter((s): s is string => !!s);
    if (!signs.length || !this.parts.lines.linesSince(v, heard).some((l) => signs.some((s) => l.includes(s)))) return false;
    if (this.s.pending?.kind === "move" && dropOf(this.s.graph, this.s.pending.step, this.s.who())) return false;
    this.s.pending = null;
    this.s.pause.notMoved(); // the room did it, whatever the player typed meanwhile
    this.s.sweptLook = { from: v.room, at: this.s.now() };
    this.parts.lines.sendLine("look");
    this.s.note = "moved off the route: looking";
    return true;
  }

  /**
   * A refused move: a shut door is worked from what it shows (`workDoor`); any other step's retry commands go in turn
   * (a lever's phrase, search), else re-plan without it.
   */
  refused(v: TravelView, step: RouteStep, rec: { held: boolean; answer: DoorAnswer }): boolean {
    if (step.probe) {
      // A shut door a lever elsewhere toggles (nav-remote-door-toggles): the plan's next steps go and work the lever.
      this.s.retryCount = 0;
      this.parts.planner.advance(v.room!);
      return this.s.running && this.s.pending === null;
    }
    if (rec.held) {
      this.parts.lines.holdFrom(v);
      return true;
    }
    this.s.held = null;
    const verbs = this.parts.doors.doorVerbsOf(step);
    if (verbs) return this.parts.doors.workDoor(v, step, verbs, rec.answer);
    const tries = this.parts.search.retriesOf(step);
    if (this.s.retryCount < tries.length) {
      // Don't Fight, Walk Away, struck at the door: back off the way it came, then come back to the door (travel-walk-door-under-blows).
      if (this.parts.doors.backOffFromDoor(v)) return true;
      const cmd = tries[this.s.retryCount];
      if (cmd.startsWith("bash ")) {
        // A way round (the Slum Street chime) beats more bashes, unless a key exit was passed: its item may be spent.
        const bashed = tries.slice(0, this.s.retryCount).filter((c) => c.startsWith("bash ")).length;
        if (bashed >= BASHES_BEFORE_DETOUR && !this.s.keyPassed && this.parts.ways.wayRound(v.room!, step)) {
          this.s.retryCount = 0;
          return this.parts.planner.surprise(v.room!, `the move "${step.command}" didn't happen`, step);
        }
        const hurt = this.parts.doors.bashHurt(v);
        if (hurt === "rest") {
          // Not sent: the recovery step rests, then the walk sends the move again and its refusal comes back here.
          this.s.note = "resting before bashing again";
          return true;
        }
        if (hurt) {
          this.parts.lines.stop(hurt);
          return false;
        }
      }
      const partySearch = cmd.startsWith("search ") && this.parts.search.mapSearch(step);
      if (partySearch && this.parts.search.recountRoom(v, "retry")) return false;
      this.s.retryCount++;
      this.s.note = cmd;
      if (partySearch) this.parts.search.askPartySearch(v, step);
      this.s.pending = { kind: "answer", at: this.s.now(), line: this.parts.lines.sendLine(cmd), heard: this.s.heard, then: "retry" };
      return false;
    }
    // A hidden exit the map knows is never given up: the search goes on, waiting longer between tries (runner-hidden-exit-search-cap).
    const search = this.parts.search.mapSearch(step);
    if (search) return this.parts.search.searchMore(v, step, search, tries);
    this.s.retryCount = 0;
    const missed = this.parts.search.chanceOf(step);
    if (missed) {
      this.parts.lines.stop(missedStop(missed));
      return false;
    }
    return this.parts.doors.doorGivenUp(v, step);
  }

  /**
   * A chance lever's answer (`SYS-platform-beta/nav-chance-lever-all-missed`): its own line says it worked, and the walk goes on;
   * on a miss the step stays, so the walk pulls it again (after a fight or a rest), and at the cap the run stops here.
   */
  private pulled(v: TravelView, heard: number): void {
    const step = this.s.route[this.s.index];
    const lever = step && step.from === v.room ? chanceLever(this.s.graph, step, this.s.who()) : null;
    if (!step || !lever) return;
    const key = stepKey(step);
    if (this.parts.lines.heardSince(v, heard, lever.said)) {
      this.s.pulls = null;
      // A loop recorded with the same pull several times in a row: it is open now.
      while (this.s.index + 1 < this.s.route.length && stepKey(this.s.route[this.s.index + 1]) === key) this.s.index++;
      this.parts.planner.advance(v.room!);
      return;
    }
    const n = (this.s.pulls?.key === key ? this.s.pulls.n : 0) + 1;
    this.s.pulls = { key, n };
    if (n < MAX_CHANCE_TRIES) return;
    this.s.pulls = null;
    this.parts.lines.stop(missedStop(step.command));
  }
}
