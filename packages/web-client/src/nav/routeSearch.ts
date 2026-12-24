import { useRef, type RefObject } from "react";
import type { RoomGraph } from "@lazarus/automation/model/stream/room-graph";
import { warmNextRow } from "@lazarus/automation/nav/overlay";
import { distancesFrom, lapExit, lapOutgrown, lapStepRefused, noRouteExplainer, REMOTE_DOOR_WHY, REMOTE_WHY, type Route, type RouteStep, type Traveller } from "@lazarus/automation/nav/route";
import { loopShut } from "@lazarus/automation/nav/families";
import type { LoopEntry } from "@lazarus/automation/nav/loops";
import { keyBuyPlanner, keyBuyReach, type KeyBuy } from "@lazarus/automation/nav/routeKeys";
import { lapShutKnown, openerPlanner } from "@lazarus/automation/nav/routeLevers";

/**
 * What the Travel lists ask about the way to a row from one room as one character: the cost, why there is no route, a key to
 * buy on the way, levers to pull on the way. Every search runs on the first ask and is kept for the next row.
 *
 * Answered for a whole list it holds about 100 MB of search tables (26,720 rooms), so only the room the player stands in may
 * have one: `useRouteSearch` keeps the last and nothing else may hold one (SYS-platform-beta/floorp-tab-memory).
 */
/**
 * The levels of the gate a lap has outgrown, in the route's own words ("levels 1–10": what Travel's refusal names, `judgeExit`),
 * for a loop row to say in place of steps (SYS-platform-beta/travel-outgrown-row-gate-levels). Null when the lap is not
 * outgrown, and when the outgrown step refuses this character for something besides their level: the row then keeps its
 * plain phrase, since the route's words would name the other reason.
 */
export function outgrownLevels(graph: RoomGraph, steps: readonly RouteStep[], who: Traveller): string | null {
  const step = steps.find((s) => lapOutgrown(graph, [s], who.level));
  const exit = step && lapExit(graph, step);
  if (!step || !exit) return null;
  const top = exit.gate?.k === "level" && exit.gate.max > 0 && who.level! > exit.gate.max ? exit.gate.max : exit.roomMax;
  // At the gate's top level nothing else may refuse the step, or the words below are not the level's.
  if (top === undefined || lapStepRefused(graph, step, { ...who, level: top })) return null;
  return lapStepRefused(graph, step, who);
}

export class RouteSearch {
  /** Route cost from the player's room to every room reachable. */
  private readonly distances: ReadonlyMap<string, number>;
  /** One shared pair of gate-waiving searches answers every row (nav-travel-overlay-responsive). */
  private readonly explain: ReturnType<typeof noRouteExplainer> | null;
  private readonly whys = new Map<string, string>();
  private readonly buys = new Map<string, KeyBuy | null>();
  /** One search, on the first ask: rules out most entries before their own searches. */
  private reach: ReadonlySet<string> | null = null;
  /** Each leg's traveller searches one tree for every row (nav-search-first-key-residual). */
  private buyPlan: ((goals: readonly string[]) => KeyBuy | null) | null = null;
  private readonly levers = new Map<string, Route | null>();
  /** ~50 rows of a first-letter search each ran a whole opener search in render, 2.4 s at 1x (nav-destinations-search-regression). */
  private leverPlan: ((goals: readonly string[]) => Route | null) | null = null;
  private warm: { sets: readonly (readonly string[])[]; next: number } | null = null;
  /** The next loop `warmStep` asks `shut` of. */
  private lap = 0;

  constructor(readonly graph: RoomGraph | null, readonly here: string | null, readonly who: Traveller) {
    this.distances = graph && here ? distancesFrom(graph, here, who) : new Map();
    this.explain = graph && here ? noRouteExplainer(graph, here, who) : null;
  }

  /** The route length to the nearest of an entry's rooms, or null when unreachable. */
  distanceTo = (rooms: readonly string[]): number | null => {
    let best: number | null = null;
    for (const r of rooms) {
      const d = this.distances.get(r);
      if (d !== undefined && (best === null || d < best)) best = d;
    }
    return best;
  };

  /** Whether a lap walks into a room this character has outgrown (`lapOutgrown`): Nearby and For You leaves the loop out. */
  outgrown = (steps: readonly RouteStep[]): boolean => !!this.graph && lapOutgrown(this.graph, steps, this.who.level);

  /** The outgrown gate's levels, as the route words them (`outgrownLevels`); null when not outgrown or not the level's alone. */
  outgrownWhy = (steps: readonly RouteStep[]): string | null => (this.graph ? outgrownLevels(this.graph, steps, this.who) : null);

  /** Why no errand ever gets this character round a loop, its open side included (`loopShut`, nav-suggested-stops-at-locked-door); else null. */
  shut = (loop: LoopEntry): string | null => (this.graph ? loopShut(this.graph, loop, this.who) : null);

  /** Why an entry shown as "no route" can't be reached (nav-noroute-reason): a gate, "no way there". Null when it can. */
  whyNoRoute = (rooms: readonly string[]): string | null => {
    if (!this.explain || this.distanceTo(rooms) !== null) return null;
    const key = rooms.join(",");
    let text = this.whys.get(key);
    if (text === undefined) this.whys.set(key, (text = this.explain(rooms)));
    return text || null;
  };

  /**
   * The way to rooms with no route but through a key item a shop in reach sells (`keyBuyPlan`, key-item-auto-buy): the
   * runner buys it first. Null when there is a route anyway or no buy opens one.
   */
  buyOnTheWay = (rooms: readonly string[]): KeyBuy | null => {
    const { graph, here, who } = this;
    if (!graph || !here || this.distanceTo(rooms) !== null) return null;
    const key = rooms.join(",");
    if (!this.buys.has(key)) {
      const reach = (this.reach ??= keyBuyReach(graph, here, who));
      this.buys.set(key, rooms.some((r) => reach.has(r)) ? (this.buyPlan ??= keyBuyPlanner(graph, here, who))(rooms) : null);
    }
    return this.buys.get(key) ?? null;
  };

  /**
   * The way to rooms with no route but through concealed exits or doors that levers in other rooms open (`openerPlan`,
   * nav-remote-openers-elsewhere, nav-remote-door-toggles). Searched only for rows whose reason names such an exit.
   */
  leversOnTheWay = (rooms: readonly string[]): Route | null => {
    const { graph, here, who } = this;
    const why = this.whyNoRoute(rooms);
    if (!graph || !here || !why || (!why.includes(REMOTE_WHY) && !why.includes(REMOTE_DOOR_WHY))) return null;
    const key = rooms.join(",");
    if (!this.levers.has(key)) this.levers.set(key, (this.leverPlan ??= openerPlanner(graph, here, who))(rooms));
    return this.levers.get(key) ?? null;
  };

  /**
   * One step of the search's shared work ahead of the first keystroke (nav-search-first-key-explainer-trees): the no-route
   * reasons' two trees, then the key-buy reach, then each loop's `shut`, then each list row's own answers (nav-travel-search-cold-first-key), in list
   * order (`sets`; a new list starts over). True while a step is left.
   */
  warmStep(sets: readonly (readonly string[])[], loops: readonly LoopEntry[] = []): boolean {
    if (!this.graph || !this.here) return false;
    if (this.explain?.warm()) return true;
    if (!this.reach) { this.reach = keyBuyReach(this.graph, this.here, this.who); return true; }
    while (this.lap < loops.length) {
      const loop = loops[this.lap++]!;
      if (lapShutKnown(this.graph, loop.steps, this.who)) continue;
      this.shut(loop);
      return true;
    }
    if (this.warm?.sets !== sets) this.warm = { sets, next: 0 };
    return warmNextRow(this.warm, this);
  }
}

/**
 * The search for where the player stands now, in a ref: a new room, character or map replaces it, and the old one is freed
 * whatever old render or callback is still about. Read it through the ref at the time of the ask; never put the
 * `RouteSearch` itself in a const a closure reads.
 */
export function useRouteSearch(graph: RoomGraph | null, here: string | null, who: Traveller): RefObject<RouteSearch> {
  const ref = useRef<RouteSearch>(null as unknown as RouteSearch);
  const had = ref.current;
  if (!had || had.graph !== graph || had.here !== here || had.who !== who) ref.current = new RouteSearch(graph, here, who);
  return ref;
}
