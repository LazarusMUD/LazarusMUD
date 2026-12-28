/** Travel runner: a shut door or other obstacle worked until it opens, is gone round, or is given up. */

import type { CombatView } from "../../automation/combat.js";
import { may, stepOrder } from "../../automation/stepOrder.js";
import { PARTY_DOOR_TOTAL, partyKeepsDoor } from "../../automation/partyDoor.js";
import { tellDoor } from "../../model/partySignal.js";
import { doorVerbs, countDoorTry, readKeyWear, nextDoorCommand, NO_DOOR_TRIES, type DoorAnswer, type DoorVerbs } from "../doorState.js";
import { stepKey, judgeExit, type RouteStep } from "../route.js";
import { stepExit } from "../stepCost.js";
import { REFUSED_RESEND_MS, REFUSED_REPEATS_MAX, AVOID_MS, MAX_DOOR_BACKOFFS, PARTY_DOOR_NOTE, BASHES_BEFORE_DETOUR, BASH_MAX_DAMAGE } from "./limits.js";
import type { TravelView } from "./types.js";
import type { TravelState } from "./state.js";
import type { Parts } from "./parts.js";

export class Doors {
  constructor(
    private readonly s: TravelState,
    private readonly parts: Pick<Parts, "lines" | "ways" | "planner" | "flight" | "search" | "answers">,
  ) {}

  /** Whether a refused step has obstacle work left (a door's verbs, or a retry command not yet tried). */
  chainLeft(step: RouteStep): boolean {
    return !!this.doorVerbsOf(step) || this.s.retryCount < this.parts.search.retriesOf(step).length || !!this.parts.search.mapSearch(step);
  }

  /** Nothing left to try at a refused step: stop when a key exit was passed (its item may be spent), else re-plan round it. */
  doorGivenUp(v: TravelView, step: RouteStep): boolean {
    this.s.door = null;
    this.s.partyDoorWait = null;
    this.stopPartyDoor();
    if (this.s.keyPassed) {
      // Avoiding the step and re-planning could lead back through the key exit with its item spent (s477, the room ticket).
      this.parts.lines.stop(`Stopped: the way on from here won't open, and going around may need another ${this.s.keyPassed}.`);
      return false;
    }
    return this.parts.planner.surprise(v.room!, `the move "${step.command}" didn't happen`, step);
  }

  /** Ends the party's door job with the `stop` tell that ends the members' tries (none when the party was never asked). */
  private stopPartyDoor(): void {
    const stop = this.s.partyDoor.end(true);
    if (stop) this.s.tell(stop.to, stop.signal);
  }

  /**
   * A door step's verbs (open, key, pick, bash) from the retry list as judged from the exit now (the key carried, the
   * odds), or null for a step with other retries (a lever's phrase, a search) or none.
   */
  doorVerbsOf(step: RouteStep): DoorVerbs | null {
    if (step.probe) return null;
    // A loop's recorded step names only its own fallback (a recorded "bash d"), or none, and may be a plain walk: a door it
    // walks through is handled as a planned route's door is, judged from the exit as the graph has it.
    const exit = stepExit(this.s.graph, step);
    const judged = exit ? judgeExit(exit, this.s.who()) : null;
    if (judged && "move" in judged && judged.move.chance) return null;
    if (judged && "move" in judged && judged.move.kind === "door") return doorVerbs(judged.move.retry, step.command);
    return step.kind === "door" ? doorVerbs(step.retry, step.command) : null;
  }

  /** The door's modifier and whether it takes a bash, from the exit's gate (a type-2 locked door takes a pick only). */
  private doorGate(step: RouteStep): { mod?: number; bash: boolean } {
    const gate = stepExit(this.s.graph, step)?.gate;
    if (gate?.k === "door") return { ...(gate.mod !== undefined ? { mod: gate.mod } : {}), bash: true };
    if (gate?.k === "locked") return { ...(gate.mod !== undefined ? { mod: gate.mod } : {}), bash: false };
    return { bash: true };
  }

  /**
   * party-door-assist (owner s694): the hold past the leader's own tries while members still try. A member's `opened` or
   * `unlocked` goes back to the door (walk, or `open`); no helper left or the party at PARTY_DOOR_TOTAL gives it up. Nothing
   * is typed while it holds. False while it holds or a line went; true to go on deciding.
   */
  partyDoorHold(v: TravelView): boolean {
    const w = this.s.partyDoorWait!;
    const step = this.s.route[this.s.index];
    if (!step || stepKey(step) !== w.key || step.from !== v.room || this.s.door?.key !== w.key) {
      this.s.partyDoorWait = null;
      // The leader is off the door (moved, or its route changed): the members hear the stop a given-up door sends, or they
      // work it on alone (party-door-hold-moved-no-stop).
      this.stopPartyDoor();
      return true;
    }
    if (!may(this.s.tier, "obstacle")) return false;
    const verbs = this.doorVerbsOf(step);
    this.s.partyDoor.read(v.doorCalls ?? {}, this.s.now());
    if (verbs && (this.s.partyDoor.opened || this.s.partyDoor.unlocked)) {
      this.s.partyDoorWait = null;
      return this.workDoor(v, step, verbs, { state: this.s.partyDoor.opened ? "open" : "closed" });
    }
    const own = this.s.door.tries.picks + this.s.door.tries.bashes;
    if (!verbs || !partyKeepsDoor({ helpers: this.s.partyDoor.helpers(this.s.now()), total: this.s.partyDoor.total(own) })) {
      this.s.partyDoorWait = null;
      return this.doorGivenUp(v, step);
    }
    this.s.note = PARTY_DOOR_NOTE;
    return false;
  }

  /**
   * A shut door, worked as a player reads it (`SYS-platform-beta/travel-door-state-aware`, owner s606): the last answer
   * (the refused move's line, or the last door command's) says its state, and only what that state needs goes: open a
   * closed door, then walk; a locked one gets the key (travel-route-keys), then picks, then bashes, and `open` after an
   * unlock. The move is sent only once the door is open. A fight still comes first (`fightFirst`, `backOffFromDoor`), and
   * the door's tries are kept for after it.
   */
  workDoor(v: TravelView, step: RouteStep, verbs: DoorVerbs, answer: DoorAnswer): boolean {
    const key = stepKey(step);
    if (this.s.door?.key !== key) {
      this.s.door = { key, tries: NO_DOOR_TRIES };
      this.s.partyDoor.end(false);
    }
    let tries = this.s.door.tries;
    if (answer.keyFailed) tries = { ...tries, keyUsed: true };
    tries = readKeyWear(tries, answer);
    tries = { ...tries, unknowns: answer.state === "unknown" ? tries.unknowns + 1 : 0 };
    this.s.door.tries = tries;
    // party-door-assist (owner s694): a member's `opened` is the door open; its `unlocked` leaves it closed (`open` next).
    const dir = step.command;
    this.s.partyDoor.read(v.doorCalls ?? {}, this.s.now());
    let state = answer.state;
    if (this.s.partyDoor.active(dir) && this.s.partyDoor.opened) state = "open";
    else if (this.s.partyDoor.active(dir) && this.s.partyDoor.unlocked && state !== "open") state = "closed";
    const own = tries.picks + tries.bashes;
    if (state === "locked" && own > 0 && (verbs.pick || verbs.bash) && this.parts.search.recountRoom(v, "retry")) return false;
    const members = this.parts.search.doorMembersHere(v);
    if (state === "locked" && own > 0 && members.length && (verbs.pick || verbs.bash)) {
      // Its own pick or bash failed: the party tries too, each what its own character can.
      const ask = this.s.partyDoor.ask(dir, members, this.doorGate(step), this.s.now());
      if (ask) this.s.tell(ask.to, ask.signal);
    }
    const party = this.s.partyDoor.active(dir);
    if (party && answer.state === "closed" && !this.s.partyDoor.unlocked) {
      // The leader's own pick worked: nobody bashes now, and the leader opens it (owner s694).
      this.s.partyDoor.unlocked = true;
      const t = tellDoor(dir, "unlocked");
      this.s.tell(t.to, t.signal);
    }
    if (party && state !== "open" && this.s.partyDoor.total(own) >= PARTY_DOOR_TOTAL) return this.doorGivenUp(v, step);
    const next = nextDoorCommand(state, verbs, tries);
    if (next === "move") {
      if (party) {
        const opened = tellDoor(dir, "opened");
        if (!this.s.partyDoor.opened) this.s.tell(opened.to, opened.signal);
        this.s.partyDoor.end(false);
      }
      this.resend(v);
      return this.s.running && this.s.pending === null;
    }
    if (next === null) {
      // Past its own tries, the leader waits while members still try and the party is under its cap (`partyDoorHold`).
      if (party && partyKeepsDoor({ helpers: this.s.partyDoor.helpers(this.s.now()), total: this.s.partyDoor.total(own) })) {
        this.s.partyDoorWait = { key };
        this.s.note = PARTY_DOOR_NOTE;
        return false;
      }
      return this.doorGivenUp(v, step);
    }
    // Don't Fight, Walk Away, struck at the door: back off the way it came, then come back to the door (travel-walk-door-under-blows).
    if (this.backOffFromDoor(v)) return true;
    // A pick worked (a member's `unlocked`): nobody bashes now (owner s694).
    if (party && this.s.partyDoor.unlocked && next !== verbs.open && !next.startsWith("wear ")) return this.doorGivenUp(v, step);
    if (next === verbs.bash) {
      // A way round (the Slum Street chime) beats more bashes, unless a key exit was passed: its item may be spent. Not while
      // party members are trying the door with it (party-door-assist: a door the party can open isn't given up at 5).
      if (tries.bashes >= BASHES_BEFORE_DETOUR && !this.s.keyPassed && !(party && this.s.partyDoor.helpers(this.s.now()) > 0) && this.parts.ways.wayRound(v.room!, step)) {
        this.stopPartyDoor();
        this.s.door = null;
        return this.parts.planner.surprise(v.room!, `the move "${step.command}" didn't happen`, step);
      }
      const hurt = this.bashHurt(v);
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
    this.s.door.tries = countDoorTry(tries, next, verbs);
    this.s.note = next;
    this.s.pending = { kind: "answer", at: this.s.now(), line: this.parts.lines.sendLine(next), heard: this.s.heard, then: "door" };
    return false;
  }

  /**
   * Whether the next bash waits: "rest" below the rest mark (the recovery step rests first), a stop's reason when no rest
   * is set and a bash could take the last HP, else null.
   */
  bashHurt(v: TravelView): "rest" | string | null {
    const cv: CombatView = { ...v, spells: v.spells, castReady: this.s.round.ready(this.s.now()) };
    // Beside a Leave on Sight monster that follows, no rest takes: the bashes go on.
    if (!this.s.leaveNow && !this.parts.flight.leaveMonster(v) && this.s.combat.recovery(cv) === "needed") return "rest";
    if (v.maxHp > 0 && v.hp <= BASH_MAX_DAMAGE) return "Stopped: too hurt to bash the door again.";
    return null;
  }

  /**
   * The obstacle tier (runner-defend-first-foundation): the recorded chain goes on from its answer, at the same try, once
   * defend, light and recover are clear (owner s606's door fight-first and every other per-chain yield are this one gate).
   * False when a line went or the chain yields (nothing sent, the try kept); true to go on deciding.
   */
  obstacleStep(v: TravelView, escape = false): boolean {
    const due = this.s.obstacleDue!;
    const step = this.s.route[this.s.index];
    if (!step || stepKey(step) !== due.key || step.from !== v.room) {
      this.dropObstacle();
      return true;
    }
    if (!escape && !may(this.s.tier, "obstacle")) return false;
    // A map-known hidden exit's search past its first tries: the move again only once the wait between tries is over.
    if (!escape && due.kind === "retry" && this.s.searchOn?.key === due.key && this.s.now() < this.s.searchOn.next) {
      this.s.note = this.parts.search.searchNote(step, this.parts.search.retriesOf(step)) ?? `searching for the hidden exit (${step.command}): waiting between tries`;
      return false;
    }
    this.dropObstacle();
    if (due.kind === "retry" || (due.stale && !escape)) {
      this.resend(v);
      return this.s.running && this.s.pending === null;
    }
    // Don't Fight, Walk Away's door back-off starts a flee inside the chain: its first move goes now (`flee`), not the route's.
    const fled = this.s.fleeing;
    const verbs = due.kind === "door" ? this.doorVerbsOf(step) : null;
    const on = due.kind === "refused" ? this.parts.answers.refused(v, step, due) : verbs ? this.workDoor(v, step, verbs, due.answer) : true;
    if (!fled && this.s.fleeing) return this.parts.flight.flee(v);
    return on;
  }

  private dropObstacle(): void {
    this.s.obstacleDue = null;
    this.s.facts = { ...this.s.facts, obstacle: false };
    this.s.tier = stepOrder(this.s.facts);
  }

  /**
   * Don't Fight, Walk Away, struck while working a shut door (`SYS-platform-beta/travel-walk-door-under-blows`, owner s607): the chain
   * gives way to the same back-off a struck rest uses (`startFlee`, toward rooms seen empty on the way here). `retryCount` is
   * kept, so once the room behind is clear the walk re-plans, comes back and takes up the door where it left off. With no
   * room seen empty yet (the trip's first step) there is no way it came: the door is worked under the blows, as before.
   */
  backOffFromDoor(v: TravelView): boolean {
    const fightBack = this.s.target.kind === "loop" || this.s.settings.attacked !== "walk";
    if (fightBack || !this.parts.flight.struckByFoeHere(v)) return false;
    if (!this.s.emptySeen.some((r) => r !== v.room)) return false;
    this.s.note = "backing off: attacked at the door";
    this.s.doorBackOff = { room: v.room!, tries: this.s.retryCount, door: this.s.door, until: this.s.now() + AVOID_MS };
    // Owner s613 ("remember + wait", travel-door-backoff-pingpong): the door's room is remembered as hostile for AVOID_MS
    // (the retreat's rule), the trip rests in the clear room and goes back only when rested, and the third back-off from
    // the same door ends the trip there, in the clear room, saying why.
    const n = (this.s.doorBackOffs.get(v.room!) ?? 0) + 1;
    this.s.doorBackOffs.set(v.room!, n);
    this.s.hostileAt.set(v.room!, this.s.now() + AVOID_MS);
    this.s.backOffRest = { stop: n >= MAX_DOOR_BACKOFFS ? `Stopped: attacked at the same door ${n} times.` : null };
    this.parts.flight.startFlee(null, "attacked at the door");
    return true;
  }

  private resend(v: TravelView): void {
    const step = this.s.route[this.s.index];
    if (!step || step.from !== v.room || this.parts.lines.heldNow() || this.refusedAgain(step)) return;
    this.s.pending = { kind: "move", step, at: this.s.now(), line: this.parts.lines.sendLine(step.command, true), heard: this.s.heard, hp: v.hp };
  }

  /**
   * The send guard: true (nothing sent) when `step`'s move was the last line sent and the game refused it, not held, under
   * REFUSED_RESEND_MS ago: whatever phase asks for it, the same refused move never goes again at once
   * (soak-planner-move-burst-throttled: the outnumbered walk-on sent a shut gate's move hundreds of times a minute). Past the
   * pause it goes (a timed exit's wait), and the REFUSED_REPEATS_MAX-th bare repeat stops the run instead.
   */
  refusedAgain(step: RouteStep): boolean {
    const r = this.s.refusedMove;
    if (!r || r.key !== stepKey(step) || r.line !== this.s.lastSentLine) return false;
    if (this.s.now() - r.at < REFUSED_RESEND_MS) {
      this.s.note = `the move "${step.command}" was refused: waiting`;
      return true;
    }
    if (r.repeats + 1 >= REFUSED_REPEATS_MAX) {
      this.parts.lines.stop(`Stopped: the game refused the move "${step.command}" and there was nothing else to try.`);
      return true;
    }
    r.resent = true;
    return false;
  }
}
