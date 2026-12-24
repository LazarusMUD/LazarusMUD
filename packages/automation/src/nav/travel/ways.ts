/** Travel runner: the route searches, the rooms and exits they avoid, and the deadly rooms they go round. */

import { planRoute, isRoute, stepKey, type RouteOptions, type RouteStep, type RoomSet } from "../route.js";
import { openerPlan } from "../routeLevers.js";
import { stepExit, stepsToll } from "../stepCost.js";
import { TIMED_SLACK_MS } from "../recoverySteps.js";
import { AVOID_MS, SKIP_NOTE_MS } from "./limits.js";
import type { TravelState } from "./state.js";
import type { Parts } from "./parts.js";

export class Ways {
  constructor(
    private readonly s: TravelState,
    private readonly parts: Pick<Parts, "lines" | "planner">,
  ) {}

  /** trip-key-buy: a skipped trip's note stays on the walking line a while (`SKIP_NOTE_MS`), not lost to "walking the loop". */
  tripSkipped(note: string): true {
    this.s.note = note;
    this.s.skipNote = { text: note, until: this.s.now() + SKIP_NOTE_MS };
    return true;
  }

  /** The tolls on the way from `room` back to the loop's nearest room (0 off a loop or with no way back). */
  tollsBack(room: string): number {
    if (this.s.target.kind !== "loop") return 0;
    const back = planRoute(this.s.graph, room, this.s.target.steps.map((st) => st.from), this.s.who(), this.avoiding());
    return isRoute(back) ? stepsToll(this.s.graph, back.steps) : 0;
  }

  /** The rooms the walk to the loop aims at: the plan's (`approachGoals`, a gated lap's first room), else every lap room. */
  approachGoals(): readonly string[] {
    if (this.s.target.kind !== "loop") return [];
    return this.s.target.approach ?? this.s.target.steps.map((s) => s.from);
  }

  /** Whether a route to the current goal avoids this refused step (a loop: always, as before). */
  wayRound(room: string, step: RouteStep): boolean {
    // On the walk to a loop its goal is any of its rooms, as plan() routes it: with no other way in, the bashes go on
    // (s509 live: a level-4 bot gave up on the Sewer Tunnel door at 1:777 after five misses at a 40% chance,
    // `SYS-platform-beta/bots-cap4-sewer-door-777`).
    const approach = this.s.target.kind === "loop" && this.s.leg === "approach" ? this.approachGoals() : null;
    const goals = (this.s.keyTrip ? [this.s.keyTrip.room] : undefined) ?? this.s.buyTrip?.goals ?? this.s.tradeTrip?.goals ?? this.s.bankTrip?.goals ?? this.s.trainTrip?.goals ?? this.s.safeStop?.goals ?? (this.s.target.kind === "destination" ? this.s.target.goals : approach);
    // On the loop itself the way on is the step's own room (lapRoute goes round to it): going round needs a route there
    // without this exit, or the loop stops at five misses with the door the only way on
    // (`SYS-platform-beta/travel-loop-door-detour-no-way-round`, owner s694).
    if (!goals) return this.s.target.kind === "loop" && this.s.leg === "loop" ? this.routeAround(room, [step.to], step) : true;
    return this.routeAround(room, goals, step);
  }

  /** Whether a route from `room` to `goals` avoids this refused step. */
  private routeAround(room: string, goals: readonly string[], step: RouteStep): boolean {
    const opts = this.avoiding();
    return isRoute(planRoute(this.s.graph, room, goals, this.s.who(), { ...opts, avoidExits: new Set([...(opts.avoidExits ?? []), stepKey(step)]) }));
  }

  /**
   * A refused step's exit is avoided for AVOID_MS. A timed exit (`gate.k` "timed", the 1:288 portal) is shut for at most
   * `every` seconds per phase and then open as long, so `every` (plus a tick of slack) after the refusal it is open: the
   * avoid ends then (SYS-platform-beta/nav-timed-portal-wait).
   */
  avoidStep(step: RouteStep): void {
    const exit = stepExit(this.s.graph, step);
    const key = stepKey(step);
    if (exit?.gate?.k === "timed") {
      const until = this.s.now() + exit.gate.every * 1000 + TIMED_SLACK_MS;
      this.s.avoidExits.set(key, until);
      this.s.timedShut.set(key, { until, name: `the exit ${exit.direction.toLowerCase()} from ${this.s.graph.rooms.get(step.from)?.name ?? step.from}` });
      return;
    }
    const cmd = this.parts.lines.commandGate(step);
    if (cmd?.needs.some((n) => n.k === "nomonsters")) this.s.crowded.set(key, cmd.phrase);
    this.s.avoidExits.set(key, this.s.now() + AVOID_MS);
  }

  avoiding(): RouteOptions {
    const now = this.s.now();
    for (const m of [this.s.avoid, this.s.avoidExits, this.s.timedShut]) for (const [k, until] of m) if ((typeof until === "number" ? until : until.until) <= now) m.delete(k);
    const fixed = this.s.target.kind === "destination" ? this.s.target.avoid ?? [] : [];
    const shut = this.shutRooms();
    return { avoid: new Set([...this.s.avoid.keys(), ...fixed]), avoidExits: new Set(this.s.avoidExits.keys()), ...(shut ? { shut } : {}) };
  }

  /** Go Around Deadly Rooms on: the rooms no search enters, the lap's own excepted. The one place that decides. */
  shutRooms(): RoomSet | undefined {
    if (!this.s.settings.aroundDeadly || !this.s.danger.lethal?.size || this.s.letIn === "all") return undefined;
    if (!this.s.offLapDeadly) {
      const lap = new Set(this.s.target.kind === "loop" ? this.s.target.steps.flatMap((s) => [s.from, s.to]) : []);
      // Up to 20,000 rooms a character: no copy of them unless the lap walks one.
      const { lethal } = this.s.danger;
      this.s.offLapDeadly = [...lap].some((k) => lethal.has(k)) ? new Set([...lethal.keys()].filter((k) => !lap.has(k))) : lethal;
    }
    const open = this.s.letIn;
    const off = this.s.offLapDeadly;
    const shut = open ? { has: (k: string) => off.has(k) && !open.has(k), size: off.size - [...open].filter((k) => off.has(k)).length } : off;
    return shut.size ? shut : undefined;
  }

  /**
   * The way under way, planned again from `room` for the deadly rooms as they are now; false = stopped. An errand off a begun lap
   * that has no safe way any more is given up with its reason, as one is that had none to begin with. On the lap only a way
   * round that enters one is planned again at once; the next lap is planned whole, so it also takes back a way that is safe again.
   */
  replanDeadly(room: string): boolean {
    if (this.s.leg === "retreat" || this.s.leg === "rejoin") return true; // both plan the way on when they end
    this.s.deadlyMoved = false;
    if (!this.s.settings.aroundDeadly || this.s.index >= this.s.route.length) return true;
    if (this.s.leg === "loop") {
      const shut = this.shutRooms();
      this.s.partLap = true;
      if (!shut || !this.s.route.slice(this.s.index).some((s) => shut.has(s.to))) return true;
      this.keepLapPlace(room);
      return this.parts.planner.plan(room);
    }
    const errand = this.s.keyTrip || this.s.shopFirst || this.s.buyTrip ? null : this.s.tradeTrip ?? this.s.bankTrip ?? this.s.trainTrip;
    if (!errand || this.s.lapFrom === null || this.withYes(errand.goals, () => isRoute(this.planAround(room, errand.goals)))) return this.parts.planner.plan(room);
    const to = this.s.tradeTrip ? "a shop that trades what's due" : this.s.bankTrip ? "the bank" : this.s.trainTrip?.member ? `a trainer for ${this.s.trainTrip.member}'s level` : "the trainer";
    if (this.s.trainTrip?.member) this.s.host.drop();
    this.s.tradeTrip = this.s.bankTrip = this.s.trainTrip = null;
    return this.parts.planner.plan(room) && this.tripSkipped(`every way to ${to} goes through deadly rooms, carrying on`);
  }

  /** The trip under way off the lap (`plan`'s order), null for none. */
  private tripNow(): object | null {
    return this.s.keyTrip ?? this.s.shopFirst ?? this.s.buyTrip ?? this.s.tradeTrip ?? this.s.bankTrip ?? this.s.trainTrip ?? null;
  }

  /**
   * `choose` with the deadly rooms shut; only when it finds nothing, and only with the player's yes, again with a deadly goal
   * let in, then with all of them. `choose` must change nothing when it fails. An errand off a begun lap never gets the yes.
   * The rooms an escape took (`fledInto`) are tried first and need no yes.
   */
  withYes(goals: readonly string[], choose: () => boolean): boolean {
    if (choose()) return true;
    const shut = this.s.letIn ? undefined : this.shutRooms();
    if (!shut) return false;
    const trip = this.tripNow();
    const yes = this.s.deadlyOk && (!trip || this.s.lapFrom === null || trip === this.s.openTrip);
    const own = goals.filter((g) => shut.has(g));
    const tries: (ReadonlySet<string> | "all")[] = this.s.fledInto.size ? [new Set(this.s.fledInto)] : [];
    if (yes) tries.push(...(own.length ? [new Set(own)] : []), "all");
    for (const open of tries) {
      if (!this.lettingIn(open, choose)) continue;
      if (yes) this.s.openTrip = this.tripNow();
      return true;
    }
    return false;
  }

  /** `search` with these deadly rooms let in. */
  lettingIn<T>(open: ReadonlySet<string> | "all", search: () => T): T {
    const was = this.s.letIn;
    this.s.letIn = open;
    try {
      return search();
    } finally {
      this.s.letIn = was;
    }
  }

  /**
   * A way out of here (a flight's next step, a back-off): round the deadly rooms when there is one, else through them, since
   * getting away comes first. `search` reads `avoiding()` itself, so the second try sees them open.
   */
  escape(search: () => RouteStep[] | null): RouteStep[] | null {
    const safe = search();
    const shut = safe ? undefined : this.shutRooms();
    if (!shut) return safe;
    const steps = this.lettingIn("all", search);
    for (const st of steps ?? []) if (shut.has(st.to)) this.s.fledInto.add(st.to);
    return steps;
  }

  /** The way ahead still crosses deadly rooms an escape took, with the box on: the note says why (`BACK_THROUGH_NOTE`). */
  backThroughDeadly(): boolean {
    if (!this.s.fledInto.size || !this.s.settings.aroundDeadly || this.s.leg === "retreat" || this.s.leg === "rejoin") return false;
    return this.s.route.slice(this.s.index).some((s) => this.s.fledInto.has(s.to));
  }

  /** The steps of the way to `goals` with the deadly rooms let in, when they are shut: an errand's note says what the box cost it. */
  openSteps(room: string, goals: readonly string[]): number | null {
    if (this.s.letIn || !this.shutRooms() || goals.length === 0) return null;
    const r = this.lettingIn("all", () => this.planAround(room, goals));
    return isRoute(r) ? r.steps.length : null;
  }

  /** After a search found nothing: whether letting the deadly rooms in finds a way (then the stop says so). */
  onlyDeadly(open: () => boolean): boolean {
    return !this.s.letIn && !!this.shutRooms() && this.lettingIn("all", open);
  }

  /** Whether `choose` would find something to do, with what it set put back: it only words a stop. */
  would(choose: () => boolean): boolean {
    const { leg, route, index, note, keyTrip, buyTrip, timedWait } = this.s;
    const yes = choose();
    Object.assign(this.s, { leg, route, index, note, keyTrip, buyTrip, timedWait });
    return yes;
  }

  /**
   * A route round the learned danger rooms (`nav/danger.ts`) when there is one; else the plain route, with `dangerAhead`
   * naming the first danger room it passes (the walk note says so). The goals themselves are never avoided.
   */
  /** A route round every learned danger room (the goals excepted), or why there is none. */
  planSafe(room: string, goals: readonly string[]): ReturnType<typeof planRoute> {
    const opts = this.avoiding();
    return planRoute(this.s.graph, room, goals, this.s.who(), { ...opts, avoid: new Set([...(opts.avoid ?? []), ...[...this.s.danger.rooms.keys()].filter((k) => !goals.includes(k))]) });
  }

  planAround(room: string, goals: readonly string[]): ReturnType<typeof planRoute> {
    this.s.dangerAhead = null;
    const opts = this.avoiding();
    if (this.s.danger.rooms.size > 0) {
      const around = planRoute(this.s.graph, room, goals, this.s.who(), { ...opts, avoid: new Set([...(opts.avoid ?? []), ...this.s.danger.rooms.keys()]) });
      if (isRoute(around)) return around;
      // A bot walled in by rooms that hurt crosses those, still round the rest: the heavy monsters' rooms above all.
      const cross = this.s.hurting?.crossable();
      if (cross?.size) {
        const through = planRoute(this.s.graph, room, goals, this.s.who(), { ...opts, avoid: new Set([...(opts.avoid ?? []), ...[...this.s.danger.rooms.keys()].filter((k) => !cross.has(k))]) });
        if (isRoute(through)) return through;
      }
    }
    // Through a concealed exit that levers in other rooms open (nav-remote-openers-elsewhere): the re-plan works them again,
    // which only re-opens it. A refused move through it is in `avoidExits`, so a lock that won't open ends the run. One that works
    // by chance is pulled where it is until it does, and at the cap the run stops there (`Answers.pulled`): no walk on, no avoid.
    const plain = planRoute(this.s.graph, room, goals, this.s.who(), opts);
    const r = isRoute(plain) ? plain : openerPlan(this.s.graph, room, goals, this.s.who(), opts) ?? plain;
    if (isRoute(r)) {
      const hit = r.steps.map((s) => s.to).find((k) => this.s.danger.rooms.has(k) && !goals.includes(k));
      if (hit) this.s.dangerAhead = { room: this.s.graph.rooms.get(hit)?.name ?? hit, why: this.s.danger.rooms.get(hit) ?? "" };
    }
    return r;
  }

  /**
   * The command the game refused because a monster is here, when it is the only way on (Deep Dark Pit 12:1799, s264): the runner
   * fights only as set and can't see in the dark, so it stops and says why, not "no way there".
   */
  crowdedWay(room: string, goals: readonly string[]): string | undefined {
    if (this.s.crowded.size === 0) return undefined;
    const opts = this.avoiding();
    const via = planRoute(this.s.graph, room, goals, this.s.who(), { ...opts, avoidExits: new Set([...(opts.avoidExits ?? [])].filter((k) => !this.s.crowded.has(k))) });
    return isRoute(via) ? via.steps.map((s) => this.s.crowded.get(stepKey(s))).find((p) => p !== undefined) : undefined;
  }

  /** Leaving the lap part-walked (a rest, a flight, a trip): its next step is where the lap goes on from (`lapPlace`). */
  keepLapPlace(room: string | null): void {
    if (this.s.leg !== "loop" || this.s.target.kind !== "loop") return;
    // Arrived but not yet counted (the break comes before the walk reads the move): that step is walked.
    const step = this.s.route[this.s.index];
    const i = step && room && step.to === room && step.from !== room ? this.s.index + 1 : this.s.index;
    if (i >= this.s.route.length) return;
    this.s.lapPlace ??= this.s.route[i] ?? null;
  }
}
