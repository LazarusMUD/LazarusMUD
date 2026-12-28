/** Travel runner: the lines it sends and what the game said back (stop, the send, held and landed lines). */

import { HELD_NOTE, HELD_PROBE_MS } from "../../automation/cannotAct.js";
import { moveBack } from "../../automation/paths.js";
import { FEAR_NOTE, isFightLine } from "../../automation/fear.js";
import { doorAnswer } from "../doorState.js";
import { tellExit } from "../../model/partySignal.js";
import type { RouteStep } from "../route.js";
import { commandGateOf } from "../routeJumps.js";
import { cannotActLines, heldLine, holdEndLines } from "../../model/stream/matchers.js";
import { roleLine } from "../../model/originals.js";
import type { ExitGate } from "../gates.js";
import { ANSWER_TIMEOUT_MS, HELD_RETRY_MS, STRUCK_STAYS } from "./limits.js";
import type { MoveInFlight, TravelView, Pending } from "./types.js";
import type { TravelState } from "./state.js";
import type { Parts } from "./parts.js";

export class Lines {
  constructor(
    private readonly s: TravelState,
    private readonly parts: Pick<Parts, "search">,
  ) {}

  /**
   * The move the run typed and is still waiting to land (sent at `at`, from room `from`), or null: a step of the route or of a
   * flight. A run that stopped with one on its way still tells it (`leftMoving`): the next to type a move (Step Back, the
   * walk-out before logging off) must wait for the landing. The caller drops it by its line or the room.
   */
  moveInFlight(): MoveInFlight | null {
    const left = this.s.leftMoving;
    if (!this.s.running) return left && this.s.now() - left.at < ANSWER_TIMEOUT_MS ? left : null;
    const p = this.s.pending?.kind === "move" ? this.s.pending : this.s.fleeWait;
    if (!p) return null;
    // Its line number, so a refusal ends the wait for it; not for a move that can land after its line is done (a drop, a command's teleport).
    const late = p.step.kind === "drop" || !!this.commandGate(p.step);
    return { from: p.step.from, at: p.at, ...(late ? {} : { line: p.line }) };
  }

  stop(why: string): void {
    this.s.weaponGaveUp = null; // a new run or Resume tries the weapon again
    this.s.fightArm.reset();
    if (!this.s.running) return;
    this.parts.search.endPartySearch();
    if (this.s.exitAsked) {
      // party-typed-exits: the members are ready to follow; a leader that walks off by hand now must not pull them through.
      const t = tellExit(this.s.exitAsked.from, this.s.exitAsked.to, "stop");
      this.s.exitAsked = null;
      this.s.tell(t.to, t.signal);
    }
    this.s.leftMoving = this.moveInFlight();
    this.s.running = false;
    this.s.pending = null;
    this.s.note = why;
    this.s.onChange(this.s.status);
  }

  /** The player sent a line that holds the run until it is done (`passthrough.ts` `pause`); `line` is its number, `moves` whether it can move them (`mayMove`). */
  holdFor(line: number, moves = true): void {
    this.s.pause.hold(line, this.s.now(), moves);
  }

  /** The view with the room the runner knows it is in (`landed`); a new room shown ends the stand-in. */
  known(v: TravelView): TravelView {
    if (!this.s.landed) return v;
    if (v.room === this.s.landed.shown) return { ...v, room: this.s.landed.at };
    this.s.landed = null;
    return v;
  }

  /** Held: no move goes until the wear-off line, or the next probe (`HELD_PROBE_MS`, `HELD_RETRY_MS`). */
  heldNow(): boolean {
    return this.s.held !== null && this.s.now() < this.s.held.next;
  }

  /** A move the player's own hold refused: wait, the exit not avoided and no try counted. */
  holdFrom(v: TravelView): void {
    this.s.held = this.s.heldSaid ? { next: this.s.now() + HELD_PROBE_MS, freed: v.freedLines ?? 0 } : { next: this.s.now() + HELD_RETRY_MS };
    this.s.note = HELD_NOTE;
  }

  /**
   * SYS-platform-beta/run-cannot-move-hold: while the character is down or can't act, what is on its way is kept straight and
   * nothing times out. A move that landed stays to be read once the hold is over. One the hold ate is dropped, so the walk sends
   * it again with no try counted, and an eaten command with a next step (a lever, a deposit) goes again itself (`again`).
   */
  holdMove(v: TravelView, down: boolean): void {
    const now = this.s.now();
    this.s.pause.rearm(now);
    if (!down) this.s.pause.notMoved(v.linesDone);
    const w = this.s.fleeWait;
    if (w && v.linesDone < w.line) w.at = now;
    else if (w && v.room === w.step.from) {
      this.s.fleeWait = null;
      this.s.fleeSteps--;
    }
    const p = this.s.pending;
    if (!p) return;
    const done = v.linesDone >= p.line;
    const refused = () => this.linesSince(v, p.heard ?? this.s.lastSentHeard).some((l) => cannotActLines().has(l.trim()));
    if (p.kind === "move") {
      if (!done) this.s.pending = { ...p, at: now };
      else if (v.room === p.step.from && !this.saidLanded(v, p) && (!this.commandGate(p.step) || down || refused())) this.s.pending = null;
      return;
    }
    if (p.again !== undefined || !p.then) {
      if (!done) this.s.pending = { ...p, at: now };
      return;
    }
    // Still queued as the character went down, or refused with no line of the player's that the refusal could be for.
    const eaten = down ? !done : done && !this.s.pause.active && refused();
    this.s.pending = { ...p, ...(done ? {} : { at: now }), ...(eaten ? { again: this.s.lastSentText } : {}) };
  }

  /**
   * SYS-platform-beta/refused-line-readers-left: the game refused the line whose answer a chain waits for (a door, a trap, a search, a
   * lever), and the hold may be over by now: the line goes again itself, as `holdMove` has it, so the refusal is never read as the
   * door's or the lever's answer. Its try was counted as it was first typed, and stays the one try.
   */
  resendRefused(v: TravelView): void {
    const p = this.s.pending;
    if (p?.kind !== "answer" || !p.then || p.again !== undefined || p.line !== this.s.lastSentLine) return;
    if (v.refusedLines?.includes(p.line)) this.s.pending = { ...p, again: this.s.lastSentText };
  }

  /** Whether `text` showed in a game line after the `heard` count. */
  heardSince(v: TravelView, heard: number, text: string): boolean {
    return this.linesSince(v, heard).some((l) => l.includes(text));
  }

  /**
   * Whether a move that stayed put was the player held, not the exit refusing: the game said so (`heldLine`), or the move
   * took a blow and the game said nothing about the exit (`STRUCK_STAYS`). `hp` = the HP when the move was sent.
   */
  heldAnswer(v: TravelView, heard: number, hp: number | undefined): boolean {
    if (this.saidHeld(v, heard)) return true;
    if (hp === undefined || v.hp >= hp || this.saidShut(v, heard)) return false;
    return ++this.s.struckStays <= STRUCK_STAYS;
  }

  /** The game itself said the player can't move, by its held line or a line that eats a move; not guessed from a blow. */
  saidHeld(v: TravelView, heard: number): boolean {
    const lines = this.linesSince(v, heard);
    const held = heldLine(); // client-matchers-from-server: undefined until the world's text arrives
    const at = held === undefined ? -1 : lines.map((l) => l.includes(held)).lastIndexOf(true);
    this.s.heldSaid = at >= 0 && !lines.slice(at + 1).some((l) => holdEndLines().has(l.trim()));
    if (at >= 0) return true;
    // nav-gated-loop-black-fortress-run: confused (ability 71), the move is eaten by a `cannotAct` role line, not by the exit:
    // waited out as held, so the exit is never avoided (the run stopped with no route at 7:1230 after a confusing spell).
    const cannot = cannotActLines();
    return lines.some((l) => cannot.has(l.trim()));
  }

  /** The game gave the exit's own refusal: no exit that way, or a shut door (a blow with it says nothing of a hold). */
  private saidShut(v: TravelView, heard: number): boolean {
    const door = doorAnswer(this.linesSince(v, heard)).state;
    return this.saidNoExit(v, heard) || door === "closed" || door === "locked";
  }

  /** The game said there is no exit that way. */
  saidNoExit(v: TravelView, heard: number): boolean {
    const noExit = roleLine("noExit");
    return noExit !== undefined && this.linesSince(v, heard).some((l) => l.includes(noExit));
  }

  /** The game lines seen after the `heard` count (as many as `heardTail` keeps), oldest first. */
  linesSince(v: TravelView, heard: number): readonly string[] {
    const fresh = Math.min((v.heardCount ?? 0) - heard, v.heardTail?.length ?? 0);
    return fresh > 0 ? (v.heardTail ?? []).slice(-fresh) : [];
  }

  /** Whether a room command's silent teleport answered with its own line (`gate.said`) after the move was sent. */
  saidLanded(v: TravelView, p: Extract<Pending, { kind: "move" }>): boolean {
    const said = this.commandGate(p.step)?.said;
    return said ? this.heardSince(v, p.heard, said) : false;
  }

  /** The special-command gate a command step goes through (its phrase, to its landing); null for any other step. */
  commandGate(step: RouteStep): Extract<ExitGate, { k: "command" }> | null {
    return commandGateOf(this.s.graph, step);
  }

  command(text: string, _v: TravelView): void {
    // autocombat-delay-after-heal: a cast that breaks the fight takes the attack with it, in the same breath.
    // Confused, one line at a time: the attack goes next, once the cast is answered (`owed`).
    const follow = this.s.combat.takeFollow();
    const back = this.s.cannotActWatch.holding ? null : follow;
    if (this.s.fear.holding && isFightLine(text)) {
      // Held or the probe: neither is a try that stops the run (a probe the fear refuses tells only that it goes on).
      this.s.combat.attackEaten();
      if (!this.s.fear.allows(text, this.s.now())) {
        this.s.note = FEAR_NOTE;
        return;
      }
    }
    this.s.pending = { kind: "answer", at: this.s.now(), line: this.sendLine(text) };
    if (back) this.s.pending = { kind: "answer", at: this.s.now(), line: this.sendLine(back) };
  }

  /** Every line the runner types; notes the ones that clear SNEAK. A move's own step keeps it. */
  sendLine(text: string, move = false): number {
    const isMove = this.s.route.some((s) => s.command === text && s.kind !== "text" && s.kind !== "command");
    this.s.round.sent(text, this.s.now(), this.s.combat.castsAttack(text));
    this.s.stealth.sent(text, isMove);
    // A route step sent as a move is echoed to the terminal (runner-move-echo): the step decides, not the words.
    this.s.lastSentText = text;
    this.s.lastSentHeard = this.s.heard;
    if (move) this.s.lastMove = { back: moveBack(text), heard: this.s.heard };
    this.s.lastSentLine = move ? this.s.send(text, { echo: true }) : this.s.send(text);
    this.s.cannotActWatch.sent(text, this.s.lastSentLine, this.s.now());
    return this.s.lastSentLine;
  }
}
