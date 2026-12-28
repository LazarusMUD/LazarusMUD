/** Travel runner: the holds for the party at typed exits and past key gates. */

import { READ_ROOM } from "../../automation/readPack.js";
import { givenName, partyNames } from "../../model/party.js";
import { PartyRecount, RECOUNT_AT_MS } from "../partyRecount.js";
import { type ExitCallBack, ExitGather } from "../../automation/partyExit.js";
import { isRoute, stepKey, type RouteStep } from "../route.js";
import type { LostWay, WayBack } from "../../automation/droppedMembers.js";
import { ASK_FRESHEN_MS, KEY_DOOR_WAIT_MS, LOST_NEAR_STEPS } from "./limits.js";
import type { TravelView } from "./types.js";
import type { TravelState } from "./state.js";
import type { Parts } from "./parts.js";

export class PartyWaits {
  constructor(
    private readonly s: TravelState,
    private readonly parts: Pick<Parts, "lines" | "ways" | "planner">,
  ) {}

  /** The leader (no one followed, members not just invited) passed a key gate or a typed text exit: wait here for those members (`keyDoorWait`). */
  waitThroughExit(v: TravelView, how: string, back: ExitCallBack | null = null): void {
    const names = this.ledNames(v);
    if (names.length && v.room) this.s.keyWait = { room: v.room, how, back, names, until: this.s.now() + KEY_DOOR_WAIT_MS, recount: new PartyRecount(this.s.now()) };
  }

  /** The party this character leads (given names; not invitees, not itself, not one left behind elsewhere); none while it follows someone. */
  ledNames(v: TravelView): string[] {
    if (!v.party || v.party.following !== null) return [];
    const self = v.self ? givenName(v.self).toLowerCase() : null;
    return v.party.members.filter((m) => !m.invited).map((m) => givenName(m.name)).filter((n) => n.toLowerCase() !== self && !this.s.drops.heavyMembers.elsewhere(n));
  }

  /** Before a typed `command` exit (party-typed-exits): true once every member is here; else it holds, or stops the run there. */
  gathered(v: TravelView, step: RouteStep, names: readonly string[]): boolean {
    const key = stepKey(step);
    if (this.s.gather?.key !== key) this.s.gather = new ExitGather(key, { from: step.from, to: step.to, phrase: step.command }, this.s.now());
    const next = this.s.gather.next(v, names, this.s.now());
    if (next.kind === "hold") {
      this.s.note = next.note;
      if (next.tell) {
        this.s.exitAsked = { from: step.from, to: step.to };
        this.s.tell(next.tell.to, next.tell.signal);
      }
      if (next.line) this.parts.lines.command(next.line, v);
      return false;
    }
    this.s.gather = null;
    if (next.kind === "stop") this.parts.lines.stop(next.why);
    return next.kind === "go";
  }

  /**
   * The hold past a typed `command` exit (party-typed-exits): the game disbanded the party, so the leader invites each member
   * as it comes through and goes on only when all have joined. Out of time, the run stops and says who did not come.
   * True while it holds, has typed a line or stopped. The leader moved out of the room (a flee, the player) ends it.
   */
  regroupHold(v: TravelView): boolean {
    const g = this.s.regroup;
    if (!g) return false;
    if (v.room !== g.room) {
      this.s.regroup = null;
      return false;
    }
    const next = g.group.next(v, this.s.now());
    if (next.kind === "done") {
      this.s.regroup = null;
      // The step was held back until now, so a trip that ends here says "Done" with the party together.
      if (this.s.route[this.s.index] === g.step) this.parts.planner.advance(v.room!);
      return !this.s.running;
    }
    if (next.kind === "out") {
      this.s.regroup = null;
      this.parts.lines.stop(`Stopped: ${next.who} didn't come through "${g.step.command}".`);
      return true;
    }
    this.s.note = next.note;
    if (next.kind === "type") this.parts.lines.command(next.line, v);
    return true;
  }

  /**
   * The hold past a key gate or a typed text exit: the note while members it waits for are not here yet, else null. A member that left the party
   * is not waited for; the leader walking on (or moved) ends it. Out of time with one still missing, the run stops, but never
   * on an old list (`PartyRecount`). A room too dark or a leader too blind to list anyone can't tell: the run goes on with the
   * members still in the party (key-door-wait-false-stop).
   */
  keyDoorWait(v: TravelView): string | null {
    const w = this.s.keyWait;
    if (!w) return null;
    if (v.room !== w.room) {
      this.s.keyWait = null;
      return null;
    }
    const here = new Set(v.roomPlayers.map((p) => givenName(p).toLowerCase()));
    const still = partyNames(v.party);
    const missing = w.names.filter((n) => !here.has(n.toLowerCase()) && still.has(n.toLowerCase()));
    if (!missing.length) {
      this.s.keyWait = null;
      return null;
    }
    const who = missing.join(", ");
    const note = `waiting for ${who}: through ${w.how}`;
    if (v.inCombat) return note;
    const unseen = v.roomDark === true || v.blind === true;
    if (w.back) {
      // party-typed-exits: a member the game left at a text exit types it on its own when asked. A carried one is in by now.
      // Where nobody is listed no one can be missed: ask once and go on; a member who was left is still following.
      const calls = v.exitCalls ?? {};
      const blocked = w.back.blocked(missing, calls);
      if (blocked.length) {
        this.s.keyWait = null;
        this.parts.lines.stop(`Stopped: ${blocked.join(", ")} can't go through ${w.how}. Ask ${blocked.length > 1 ? "them" : blocked[0]} why.`);
        return "stopped";
      }
      const ask = unseen || this.s.now() - (w.until - KEY_DOOR_WAIT_MS) >= RECOUNT_AT_MS ? w.back.ask(calls) : null;
      if (ask) this.s.tell(ask.to, ask.signal);
      if (unseen) {
        this.s.keyWait = null;
        return null;
      }
    }
    if (this.s.now() >= w.until) {
      if (unseen) {
        this.s.keyWait = null;
        return null;
      }
      const count = w.recount.last(this.s.now(), v.unreadRooms);
      if (count === "look") this.parts.lines.command(READ_ROOM, v);
      if (count !== "counted") return note;
      this.s.keyWait = null;
      this.parts.lines.stop(`Stopped: ${who} didn't come through ${w.how}.`);
      return "stopped";
    }
    if (!unseen && w.recount.enter(this.s.now())) this.parts.lines.command("", v);
    return note;
  }

  /** The way goes through a room deadly for anyone in the party, whether or not Go Around Deadly Rooms is on. */
  deadlyWay(steps: readonly RouteStep[]): boolean {
    const { lethal } = this.s.danger;
    return !!lethal?.size && steps.some((s) => lethal.has(s.to));
  }

  private stepsTo(from: string, to: string | null): RouteStep[] {
    const r = to === null ? null : this.parts.ways.planAround(from, [to]);
    return r && isRoute(r) ? r.steps : [];
  }

  /** What the question says of the way to a lost member: one round the deadly rooms, else through them, else none known. */
  private wayTo(from: string, to: string | null): LostWay {
    const ahead = this.s.dangerAhead; // a search notes the danger on its own way; this one is not walked
    let steps = this.stepsTo(from, to);
    if (!steps.length) steps = this.parts.ways.lettingIn("all", () => this.stepsTo(from, to));
    this.s.dangerAhead = ahead;
    return { steps: steps.length || null, deadly: this.deadlyWay(steps) };
  }

  private askedAt = -Infinity;

  /** A question that outlived its wait follows the party: the way is worked out again as it walks on. */
  freshenAsk(v: TravelView): void {
    const b = this.s.drops.heavyMembers.stale();
    if (!b || this.s.now() - this.askedAt < ASK_FRESHEN_MS) return;
    this.askedAt = this.s.now();
    this.s.drops.heavyMembers.forget(b.name, this.wayTo(v.room!, b.room));
  }

  /** false: stopped, or (a held member, or a lost one far off or past deadly rooms) the run holds for it as before. */
  headBack(v: TravelView, b: WayBack): boolean {
    let steps: RouteStep[] = [];
    const find = () => (steps = this.stepsTo(v.room!, b.room)).length > 0;
    // follower-left-behind-other-causes (owner s849): near and safe, or not without being asked; a yes given for the trip doesn't count.
    if (b.lost || b.near || b.yes) {
      if (!find() && b.yes?.deadly) this.parts.ways.lettingIn("all", find);
      const deadly = this.deadlyWay(steps);
      if (!steps.length || (b.yes ? deadly && !b.yes.deadly : deadly || steps.length > LOST_NEAR_STEPS)) {
        this.s.drops.heavyMembers.forget(b.name, this.wayTo(v.room!, b.room));
        return false;
      }
      // The yes covers the way on from there too, as it does for the rooms an escape took.
      if (deadly && this.s.settings.aroundDeadly) for (const st of steps) if (this.s.danger.lethal!.has(st.to)) this.s.fledInto.add(st.to);
    } else if (!this.parts.ways.withYes(b.room === null ? [] : [b.room], find)) {
      const deadly = this.parts.ways.onlyDeadly(find);
      this.s.drops.heavyMembers.forget(b.name);
      if (deadly) this.parts.lines.stop(`Stopped: every way back to ${b.name} goes through deadly rooms.`);
      else if (!b.held) this.parts.lines.stop(`Stopped: ${b.name} can follow again, but the way back to them isn't known.`);
      return false;
    }
    this.s.leg = "rejoin";
    this.s.route = steps;
    this.s.index = 0;
    this.s.rejoinFor = b.name;
    return true;
  }
}
