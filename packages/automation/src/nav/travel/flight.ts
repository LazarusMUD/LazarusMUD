/** Travel runner: a flight from a fight, a back-off to a safe room, and an attack by another player. */

import { planRoute, isRoute, stepKey, type RouteOptions, type RouteStep } from "../route.js";
import { exitLands } from "../../model/stream/room-graph.js";
import { moveBack } from "../../automation/paths.js";
import { monsterArrival } from "../../model/stream/matchers.js";
import { harmStopWhy, MAX_HARM_RETREATS } from "../recoverySteps.js";
import { ANSWER_TIMEOUT_MS, MAX_FLEE_STEPS } from "./limits.js";
import type { TravelView } from "./types.js";
import type { TravelState } from "./state.js";
import type { Parts } from "./parts.js";

export class Flight {
  constructor(
    private readonly s: TravelState,
    private readonly parts: Pick<Parts, "lines" | "ways" | "answers" | "planner" | "fight">,
  ) {}

  /**
   * The monster whose line hit the player with none listed here, once per new line from it: a line seen before the run or
   * before arriving in this room is never answered. Not one marked ignore/avoid, nor in a fight already.
   */
  /**
   * The listed monster whose blow line (hit or miss) reached the player in this room since the last call: a line seen before
   * arriving here is never answered. Not one marked ignore/avoid.
   */
  /** A Leave on Sight monster here, or null (automation-monster-priority-flee). */
  leaveMonster(v: TravelView): string | null {
    return v.monsters.find((m) => this.s.rules.get(m.toLowerCase()) === "leave") ?? null;
  }

  /** In the room of a key fight that has no way out (travel-guard-fight-no-retreat): the run can't leave it. */
  cornered(v: TravelView): boolean {
    return !!this.s.keyTrip?.noWayOut && this.s.leg === "key" && v.room === this.s.keyTrip.room;
  }

  /** A blow reached the player in this room and a monster it would fight is still here. */
  struckByFoeHere(v: TravelView): boolean {
    if (!this.s.attacked || v.room !== this.s.at) return false;
    const fights = (m: string) => {
      const r = this.s.rules.get(m.toLowerCase());
      return r !== "ignore" && r !== "avoid" && r !== "leave";
    };
    return v.hostile.some(fights) || !!(v.struckBy && v.monsters.includes(v.struckBy) && fights(v.struckBy));
  }

  /** A back-off cut short at `room`: from a room that hurts, the next nearest room to rest in; elsewhere, rest here. */
  reRetreat(room: string): boolean {
    if (this.harmAt(room)) {
      if (this.s.harmRetreats < MAX_HARM_RETREATS && this.retreatToSafe(room)) return true;
      if (!this.restsAnyway(room)) {
        this.parts.lines.stop(harmStopWhy("rest"));
        return false;
      }
    }
    this.s.route = [];
    this.s.index = 0;
    return true;
  }

  /** Whether the room's own spell hurts and the run may still leave it to rest (`restsAnyway`). */
  harmAt(room: string | null): boolean {
    return !!room && !this.s.restAnyway.has(room) && this.hurts()(room);
  }

  /**
   * Which rooms' own spells hurt this character: a bot's own set (`TravelState.hurting`); for a player, `RoomNode.harm`, and
   * `RoomNode.burns` without an item that spares it (the desert and the sunstone wristband, SYS-platform-beta/travel-desert-rest).
   */
  private hurts(): (room: string) => boolean {
    const own = this.s.hurting?.rooms();
    if (own) return (room) => own.has(room);
    let has: Set<string> | undefined;
    return (room) => {
      const n = this.s.graph.rooms.get(room);
      if (n?.harm) return true;
      return !!n?.burns && !n.burns.some((i) => (has ??= this.carried()).has(i));
    };
  }

  private carried = (): Set<string> => new Set(this.s.who().items?.map((i) => i.toLowerCase()) ?? []);

  /** What `hurts` answers from: a bot's set, or the sparing items a player has. */
  private hurtKey(): ReadonlySet<string> | string {
    const own = this.s.hurting?.rooms();
    if (own) return own;
    this.sparing ??= [...new Set([...this.s.graph.rooms.values()].flatMap((n) => n.burns ?? []))];
    const has = this.carried();
    return this.sparing.filter((i) => has.has(i)).join();
  }
  private sparing?: string[];

  /**
   * A back-off is under way through rooms that hurt, to one that doesn't: walk on. Planned again in each room, every
   * room was a back-off of its own, and past `MAX_HARM_RETREATS` of them a bot rested in the heat two rooms
   * from safety (SYS-platform-beta/bots-hurting-rooms) and a player's run stopped (SYS-platform-beta/travel-harm-back-off-count).
   */
  leavingHarm(room: string): boolean {
    if (this.s.leg !== "retreat" || this.s.route[this.s.index]?.from !== room) return false;
    return !this.hurts()(this.s.route[this.s.route.length - 1].to);
  }

  /**
   * No safe room is in reach. In a room `RoomNode.harm` doesn't mark (the desert), the run rests here, as every run once did
   * there, for a stop would leave the character standing there, still burning. False = a room `RoomNode.harm` marks, where the run stops.
   */
  restsAnyway(room: string | null): boolean {
    if (!room || this.s.graph.rooms.get(room)?.harm || !this.hurts()(room)) return false;
    this.s.restAnyway.add(room);
    this.s.hurting?.gaveUp(room);
    return true;
  }

  /**
   * Off a harmful room: to the nearest room whose spell can't hurt and that wasn't last seen with something hostile in it
   * (false = none in reach). Nearest, not the last room seen empty: s259 walked 16 river steps back to that one
   * (`SYS-platform-beta/nav-retreat-nearest-safe`); never a room seen hostile, which a flight leaves straight back into the
   * harm (`SYS-platform-beta/nav-retreat-hostile-pingpong`). Rooms seen hostile are routed round when there is a way round.
   */
  retreatToSafe(room: string): boolean {
    const of = this.hurtKey();
    if (!this.s.safeRooms || this.s.safeRooms.of !== of) {
      const hurts = this.hurts();
      this.s.safeRooms = { of, rooms: new Set([...this.s.graph.rooms.keys()].filter((k) => !hurts(k))) };
    }
    const now = this.s.now();
    for (const [k, until] of this.s.hostileAt) if (until <= now) this.s.hostileAt.delete(k);
    const goals = [...this.s.safeRooms.rooms].filter((k) => k !== room && !this.s.hostileAt.has(k));
    const steps = this.parts.ways.escape(() => {
      const opts = this.parts.ways.avoiding();
      let r = planRoute(this.s.graph, room, goals, this.s.who(), { ...opts, avoid: new Set([...(opts.avoid ?? []), ...this.s.hostileAt.keys()]) });
      if (!isRoute(r) || r.steps.length === 0) r = planRoute(this.s.graph, room, goals, this.s.who(), opts);
      return isRoute(r) && r.steps.length > 0 ? r.steps : null;
    });
    if (!steps) return false;
    this.s.harmRetreats++;
    this.parts.ways.keepLapPlace(room);
    this.s.leg = "retreat";
    this.s.route = steps;
    this.s.index = 0;
    this.s.note = "backing off to rest";
    return true;
  }

  /** D7: head back to the last room seen empty. */
  retreat(room: string): boolean {
    const empty = this.s.lastEmpty;
    if (!empty) return false;
    const steps = this.parts.ways.escape(() => {
      const r = planRoute(this.s.graph, room, empty, this.s.who(), this.parts.ways.avoiding());
      return isRoute(r) && r.steps.length > 0 ? r.steps : null;
    });
    if (!steps) return false;
    this.parts.ways.keepLapPlace(room);
    this.s.leg = "retreat";
    this.s.route = steps;
    this.s.index = 0;
    this.s.note = "backing off to rest";
    return true;
  }

  /**
   * A new attack by a player in the room: who (`this.pvp`), until they leave the room or the character does. Returns the
   * attacker's name on the decision the attack is first seen. The count is taken as seen when the run starts, so an attack
   * from before the run is never answered.
   */
  pvpCheck(v: TravelView): string | null {
    const count = v.playerAttacks ?? 0;
    if (this.s.pvpSeen < 0) this.s.pvpSeen = count;
    let fresh: string | null = null;
    if (count > this.s.pvpSeen) {
      this.s.pvpSeen = count;
      const name = v.playerAttacker ?? "";
      if (name && v.roomPlayers.some((p) => p.toLowerCase() === name.toLowerCase()) && v.room) {
        if (this.s.pvp?.name.toLowerCase() !== name.toLowerCase() || this.s.pvp.room !== v.room) this.s.pvp = { name, room: v.room, tries: 0 };
        fresh = name;
      }
    }
    if (this.s.pvp && (this.s.pvp.room !== v.room || !v.roomPlayers.some((p) => p.toLowerCase() === this.s.pvp!.name.toLowerCase()))) this.s.pvp = null;
    return fresh;
  }

  /** The player who attacked and is still in the room, or null (the wind-down walks away from them). */
  get attackedBy(): string | null {
    return this.s.pvp?.name ?? null;
  }

  /**
   * `unsafe`: a room that hurt with nothing in sight; the flee leaves it even when it looks empty. Called with no move
   * unanswered (`Answers.moveUnanswered`); `v` = the view the answer of the run's last move is read from, if it has one.
   */
  startFlee(unsafe: string | null = null, why: string | null = null, v: TravelView | null = null): void {
    this.s.fleeShut = null;
    const p = this.s.pending;
    if (v && p?.kind === "move" && v.room === p.step.from) {
      // The move was refused as the flight began: held by the game's own word, it fights on until it can move; else out at once, by
      // another exit if there is one. A hold only guessed from the blow is not waited out here (HELD_RETRY_MS under the mark):
      // if it is one, the game answers the escape with its held line.
      if (p.heard !== undefined && this.parts.lines.saidHeld(v, p.heard)) this.parts.lines.holdFrom(v);
      else this.s.fleeShut = stepKey(p.step);
    }
    this.s.fleeOwed = null;
    this.parts.ways.keepLapPlace(unsafe ?? this.s.at);
    this.s.fleeLeaving = false;
    this.s.fleeCrowd = false;
    this.s.fleeMet = false;
    this.s.fleeFrom = unsafe;
    this.s.fleeWhy = why;
    this.s.fleeing = true;
    this.s.fleeSteps = 0;
    this.s.fleeBack = false;
    this.s.fleeBad.clear();
    this.s.fleeSeen.clear();
    this.s.fleeEmptied.clear();
    this.s.fleeWait = null;
    this.s.pending = null;
  }

  /**
   * Low HP with something hostile here: one move per call toward a room last seen empty, else the nearest room not yet
   * tried, until a room has nothing hostile in it. Returns true once it does (the rest logic takes over from there).
   */
  flee(v: TravelView): boolean {
    if (this.s.fleeWait) {
      if (v.linesDone < this.s.fleeWait.line) {
        if (this.s.now() - this.s.fleeWait.at >= ANSWER_TIMEOUT_MS) this.parts.lines.stop("Stopped: the game didn't answer.");
        return false;
      }
      const { step, heard, hp, foes } = this.s.fleeWait;
      this.s.fleeWait = null;
      if (v.room === step.from && this.parts.lines.heldAnswer(v, heard, hp)) {
        // Held (travel-flee-held): the player can't move by any exit, so the exit is not avoided and the step doesn't count
        // as a flee step: the flight picks it again once the hold is over, and until then the run fights and heals on.
        this.s.fleeSteps--;
        this.parts.lines.holdFrom(v);
      } else if (v.room === step.from) this.parts.ways.avoidStep(step); // refused
      else {
        this.s.held = null;
        this.s.struckStays = 0;
        this.followedOut(step, foes, v, heard);
      }
    }
    if (this.parts.answers.moveUnanswered(v)) return false; // a line the player typed may be moving them
    if (this.parts.lines.heldNow()) return true; // the phases after this one fight, heal and cure; `walk` sends nothing
    const room = v.room!;
    this.s.at = room;
    if (v.hostile.length === 0 && !v.inCombat && room !== this.s.fleeFrom) {
      this.s.fleeing = false;
      this.s.fleeFrom = null;
      this.s.leg = "retreat";
      this.s.route = [];
      this.s.index = 0;
      this.s.note = `safe, resting ${Math.floor(v.maxHp > 0 ? (v.hp * 100) / v.maxHp : 100)}%`;
      const rest = this.s.backOffRest;
      this.s.backOffRest = null;
      if (rest?.stop) {
        this.parts.lines.stop(rest.stop);
        return false;
      }
      if (rest) this.s.combat.restNow();
      return true;
    }
    if (room !== this.s.fleeFrom && !v.inCombat && this.followersOnly(v)) {
      this.s.fleeing = false;
      this.s.fleeFrom = null;
      this.s.leg = "retreat";
      return this.parts.planner.plan(room);
    }
    this.s.fleeBad.add(room);
    this.s.fleeSeen.add(room);
    this.s.fleeEmptied.delete(room);
    if (++this.s.fleeSteps > MAX_FLEE_STEPS) {
      this.parts.lines.stop(`Stopped: ${this.s.fleeWhy ?? `HP below ${this.s.settings.runBelow}%`} and no safe room found.`);
      return false;
    }
    // Dead ends last (owner s656, runner-flee-into-dead-end): a room whose only exit leads back here is a run into a corner,
    // picked only when no other exit is open. Deadly rooms after those, with Go Around Deadly Rooms on (`escape`).
    const onward = (r: string) => !this.deadEnd(r, room);
    const avoiding = (): RouteOptions => {
      const opts = this.parts.ways.avoiding();
      return this.s.fleeShut ? { ...opts, avoidExits: new Set([...(opts.avoidExits ?? []), this.s.fleeShut]) } : opts;
    };
    const onwardsRound = (hot?: ReadonlySet<string>) => {
      const bad = (r: string) => this.s.fleeBad.has(r) || !!hot?.has(r);
      const opts = avoiding();
      const options = { ...opts, avoid: new Set([...(opts.avoid ?? []), ...this.s.fleeBad, ...(hot ?? [])]) };
      const way = this.fleeStep(room, this.s.emptySeen.filter((r) => !bad(r)), options) ??
        this.fleeStep(room, this.neighbours(room, (r) => !bad(r) && !this.s.fleeSeen.has(r) && onward(r)), options) ??
        this.fleeStep(room, this.neighbours(room, (r) => !bad(r) && onward(r)), options) ??
        // What it runs from came along, so a room it left is empty again: back there before a corner, and before giving up.
        this.fleeStep(room, this.neighbours(room, (r) => this.s.fleeEmptied.has(r) && !hot?.has(r)), {
          ...options, avoid: new Set([...options.avoid].filter((r) => !this.s.fleeEmptied.has(r) || !!hot?.has(r))),
        }) ??
        this.fleeStep(room, this.neighbours(room, (r) => !bad(r) && !this.s.fleeSeen.has(r)), options) ??
        this.fleeStep(room, this.neighbours(room, (r) => !bad(r)), options);
      return way && [way];
    };
    // A bot runs into a room that hurts it only when nothing else is open (SYS-platform-beta/bots-crossing-cost-fights).
    const hot = this.s.hurting?.rooms();
    const onwards = () => (hot?.size ? onwardsRound(hot) : null) ?? onwardsRound();
    // Only deadly rooms lie ahead: back to a room it fled from, if that exit is open, before one that can kill in a round (owner
    // s853: cornered in Darkwood's vortex room, a flight planned 100 steps through the Black Wasteland and typed `go vortex`).
    const back = () => {
      const way = this.fleeStep(room, this.neighbours(room, () => true), avoiding());
      return way && [way];
    };
    let steps = onwards();
    if (!steps && this.s.fleeShut) {
      this.s.fleeShut = null; // no other way out: that exit again
      steps = onwards();
    }
    if (!steps && (this.s.fleeBack || this.parts.ways.onlyDeadly(() => !!onwards()))) {
      steps = back();
      this.s.fleeBack ||= !!steps;
    }
    const step = (steps ?? this.parts.ways.escape(onwards))?.[0];
    if (!step) {
      this.parts.lines.stop(`Stopped: ${this.s.fleeWhy ?? `HP below ${this.s.settings.runBelow}%`} and nowhere safe to run.`);
      return false;
    }
    this.s.note = this.s.fleeLeaving && this.s.fleeWhy ? `leaving: ${this.s.fleeWhy}` : `running (${step.command}): ${this.s.fleeWhy ?? `HP below ${this.s.settings.runBelow}%`}`;
    this.s.fleeWait = { line: this.parts.lines.sendLine(step.command, true), at: this.s.now(), step, heard: this.s.heard, hp: v.hp, foes: [...v.hostile] };
    return false;
  }

  /**
   * Monsters follow (SYS-monster-movement/post-boot-follow-chance). A flight step landed: when the game said each hostile of the
   * room it left came in behind it, that room is no longer one to stay out of. Without this, a run followed into a corner stopped
   * with "nowhere safe to run" beside an empty room. The arrival line is the evidence: the same name in both rooms may be two monsters.
   */
  private followedOut(step: RouteStep, foes: readonly string[], v: TravelView, heard: number): void {
    const back = moveBack(step.command);
    if (foes.length === 0 || !back) return;
    const came = this.cameFrom(v, heard, back);
    if (!this.allCame(foes, came)) return;
    this.s.fleeEmptied.add(step.from);
    this.s.hostileAt.delete(step.from);
  }

  /**
   * Out of the room, with only what followed still here, and that no reason to run on: fewer than a crowd are fought, and a Leave on
   * Sight monster is walked on with (`leaveOn`). Without this the run went from room to room until it stopped. Never under the run mark.
   */
  private followersOnly(v: TravelView): boolean {
    if ((!this.s.fleeCrowd && !this.s.fleeMet) || this.s.combat.mustRun(v)) return false;
    if (this.s.fleeCrowd) return !this.leaveMonster(v) && !this.parts.fight.crowdHere(v);
    return !this.metHere(v, "leave") && v.hostile.every((m) => this.s.rules.get(m.toLowerCase()) === "leave");
  }

  /** The monsters the game said came in from that side after the `heard` count, by lower-case name. */
  private cameFrom(v: TravelView, heard: number, back: string | null): string[] {
    if (!back) return [];
    return this.parts.lines.linesSince(v, heard).map(monsterArrival).filter((a) => a?.from === back).map((a) => a!.name.toLowerCase());
  }

  /** The monsters the game said came in from any other side than that one, by lower-case name. */
  private cameElsewhere(v: TravelView, heard: number, back: string | null): string[] {
    return this.parts.lines.linesSince(v, heard).map(monsterArrival).filter((a) => a && a.from !== back).map((a) => a!.name.toLowerCase());
  }

  /** Whether each of `foes` is among those that came in, two of a name counted as two. */
  private allCame(foes: readonly string[], came: readonly string[]): boolean {
    const left = [...came];
    return foes.every((foe) => {
      const i = left.indexOf(foe.toLowerCase());
      if (i >= 0) left.splice(i, 1);
      return i >= 0;
    });
  }

  /**
   * Keeps which monsters here only followed the character in (SYS-monster-movement/post-boot-follow-chance). The arrival line can
   * be read before the room is, so a room change reads the lines back to the move. A room reached by no move of ours has none.
   */
  seeFollowers(v: TravelView, heardBefore: number): void {
    const here = this.s.behind;
    if (v.room === here.room) {
      const more = this.cameFrom(v, heardBefore, here.back), blank = v.monsters.length === 0;
      // A blank list may still have its monsters in the room, so what was listed waits to be compared with the next list that names any.
      const names = blank ? here.names : this.stillHere(v, here);
      // Gone or not, one of the name from another side means the name alone can't vouch any more.
      const others = blank || here.blank ? this.cameElsewhere(v, heardBefore, here.back) : [];
      this.s.behind = { ...here, blank, listed: blank ? here.listed : v.monsters, hostile: v.hostile, names: [...names.filter((n) => !others.includes(n)), ...more] };
      return;
    }
    const move = this.s.lastMove;
    this.s.lastMove = null;
    // Everything hostile in the room just left came along: that room is open to rest in again.
    if (move && here.room && here.hostile.length > 0 && this.allCame(here.hostile, this.cameFrom(v, move.heard, move.back))) this.s.hostileAt.delete(here.room);
    this.s.behind = { room: v.room, blank: v.monsters.length === 0, listed: v.monsters, hostile: v.hostile, back: move?.back ?? null, names: move ? this.cameFrom(v, move.heard, move.back) : [] };
  }

  /**
   * The followers less one for each of the name gone from the room's list (killed, or left), or a later one of that name would pass
   * for a follower. Only what was listed can go: an arrival line may be read before the list shows its monster.
   * Never asked of a blank list: the engine's list is empty after a look in the dark or blind (`OccupantsView.viewed`), a frame before
   * the client knows it is dark, and after a session entered afresh (`streamCore.ts` freshEntry), with the monsters still there.
   */
  private stillHere(v: TravelView, here: { listed: readonly string[]; names: readonly string[] }): string[] {
    const now = v.monsters.map((m) => m.toLowerCase()), names = [...here.names];
    for (const was of here.listed) {
      const listed = now.indexOf(was.toLowerCase());
      if (listed >= 0) now.splice(listed, 1);
      else if (names.includes(was.toLowerCase())) names.splice(names.indexOf(was.toLowerCase()), 1);
    }
    return names;
  }

  /**
   * The monster of that rule met in this room, null when each only followed the character in: the room itself is then no place to
   * stay out of. More of a name here than came in behind means one stood here already.
   */
  metHere(v: TravelView, rule: "leave" | "avoid"): string | null {
    return v.monsters.find((m) => this.s.rules.get(m.toLowerCase()) === rule && !this.onlyFollowed(v, m)) ?? null;
  }

  /** A monster here that did not just follow the character in. */
  othersHere(v: TravelView): boolean {
    return v.monsters.some((m) => !this.onlyFollowed(v, m));
  }

  /** No more of that name here than came in behind. */
  private onlyFollowed(v: TravelView, monster: string): boolean {
    const count = (names: readonly string[]) => names.filter((n) => n.toLowerCase() === monster.toLowerCase()).length;
    return count(v.monsters) <= count(this.s.behind.names);
  }

  private fleeStep(room: string, goals: readonly string[], opts: RouteOptions): RouteStep | null {
    if (goals.length === 0) return null;
    const r = planRoute(this.s.graph, room, goals, this.s.who(), opts);
    return isRoute(r) ? r.steps[0] ?? null : null;
  }

  /**
   * `to` has no way on but back to `from`: no other exit a run can take in one move. A door, a locked or timed exit, a trap, a
   * search or a never exit is not a way on (a door may be shut, and a flee step doesn't stop to open one: the s655 Sealed Tomb
   * had only a locked door). The test only ranks a room last, it never refuses one.
   */
  private deadEnd(to: string, from: string): boolean {
    return !(this.s.graph.rooms.get(to)?.exits ?? []).some((e) => {
      const r = exitLands(e);
      if (r === to || r === from) return false;
      const g = e.gate;
      return !g || !(g.k === "door" || g.k === "locked" || g.k === "timed" || g.k === "trap" || g.k === "never" || (g.k === "hidden" && g.search));
    });
  }

  private neighbours(room: string, ok: (r: string) => boolean): string[] {
    const exits = this.s.graph.rooms.get(room)?.exits ?? [];
    return exits.map(exitLands).filter((r) => r !== room && ok(r));
  }
}
