/** Travel runner: a flight from a fight, a back-off to a safe room, and an attack by another player. */

import { planRoute, isRoute, type RouteOptions, type RouteStep } from "../route.js";
import { exitLands } from "../../model/stream/room-graph.js";
import { harmStopWhy, MAX_HARM_RETREATS } from "../recoverySteps.js";
import { ANSWER_TIMEOUT_MS, MAX_FLEE_STEPS } from "./limits.js";
import type { TravelView } from "./types.js";
import type { TravelState } from "./state.js";
import type { Parts } from "./parts.js";

export class Flight {
  constructor(
    private readonly s: TravelState,
    private readonly parts: Pick<Parts, "lines" | "ways">,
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

  /** `unsafe`: a room that hurt with nothing in sight; the flee leaves it even when it looks empty. */
  startFlee(unsafe: string | null = null, why: string | null = null): void {
    this.parts.ways.keepLapPlace(unsafe ?? this.s.at);
    this.s.fleeLeaving = false;
    this.s.fleeFrom = unsafe;
    this.s.fleeWhy = why;
    this.s.fleeing = true;
    this.s.fleeSteps = 0;
    this.s.fleeBack = false;
    this.s.fleeBad.clear();
    this.s.fleeSeen.clear();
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
      const { step, heard, hp } = this.s.fleeWait;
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
      }
    }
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
    this.s.fleeBad.add(room);
    this.s.fleeSeen.add(room);
    if (++this.s.fleeSteps > MAX_FLEE_STEPS) {
      this.parts.lines.stop(`Stopped: ${this.s.fleeWhy ?? `HP below ${this.s.settings.runBelow}%`} and no safe room found.`);
      return false;
    }
    // Dead ends last (owner s656, runner-flee-into-dead-end): a room whose only exit leads back here is a run into a corner,
    // picked only when no other exit is open. Deadly rooms after those, with Go Around Deadly Rooms on (`escape`).
    const onward = (r: string) => !this.deadEnd(r, room);
    const onwardsRound = (hot?: ReadonlySet<string>) => {
      const bad = (r: string) => this.s.fleeBad.has(r) || !!hot?.has(r);
      const opts = this.parts.ways.avoiding();
      const options = { ...opts, avoid: new Set([...(opts.avoid ?? []), ...this.s.fleeBad, ...(hot ?? [])]) };
      const way = this.fleeStep(room, this.s.emptySeen.filter((r) => !bad(r)), options) ??
        this.fleeStep(room, this.neighbours(room, (r) => !bad(r) && !this.s.fleeSeen.has(r) && onward(r)), options) ??
        this.fleeStep(room, this.neighbours(room, (r) => !bad(r) && onward(r)), options) ??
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
      const way = this.fleeStep(room, this.neighbours(room, () => true), this.parts.ways.avoiding());
      return way && [way];
    };
    let steps = onwards();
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
    this.s.fleeWait = { line: this.parts.lines.sendLine(step.command, true), at: this.s.now(), step, heard: this.s.heard, hp: v.hp };
    return false;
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
