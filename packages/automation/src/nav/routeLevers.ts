/**
 * Lever and opener chains (`SYS-platform-beta/nav-route`): a route through exits that a lever or opener in
 * another room opens, found by chaining the openers in reach. Split from `route.ts` (client-runner-pure-modules).
 */

import { exitLands, movesOf, type RoomExit, type RoomGraph } from "../model/stream/room-graph.js";
import type { Opener, RemoteLock, RemoteOpener } from "./gates.js";
import { atStart, COST, isRoute, judgeExit, judgeOpener, lapExit, lapStepRefused, notNever, planRoute, remoteLocks, type Route, routeIn, type RouteOptions, type RouteStep, routeTree, type RouteTreeMaps, search, stepKey, type Traveller } from "./route.js";

/** How many concealed exits one `openerPlan` opens from other rooms, at most (the Treetops chain needs five). */
// cap: internal at most 6 remote concealed-exit openers per plan (the Treetops chain 16:547..16:569 needs 5)
export const MAX_REMOTE_LOCKS = 6;

/** Every order of a few openers (a lock with para2 < 0 takes its phrases in any order); more than four keep theirs. */
function openerOrders<T>(via: readonly T[]): T[][] {
  if (via.length <= 1 || via.length > 4) return [[...via]];
  return via.flatMap((first, i) => openerOrders([...via.slice(0, i), ...via.slice(i + 1)]).map((rest) => [first, ...rest]));
}

/**
 * `SYS-platform-beta/nav-remote-openers-elsewhere`: the way to `goals` through concealed exits that phrases typed in other
 * rooms open (`RemoteLock`): walk to each opener's room, type its phrase there (a `lever` step that stays put), then go
 * on. Crypt 1:1056 north, on the way to the Large Tomb: `pull lever` at 1:1044, then at 1:1038. The opened exit re-hides
 * 300 s after its last lock clears (engine exitRelock.ts RELOCK_SECONDS), so each lock is worked just before the walk
 * through it; a re-hidden one is refused, and the runner plans again from there. A door a lever toggles (`nav-remote-door-toggles`) is tried
 * first, as it may stand open (`toggleLegs`). Null when there is a route anyway, when
 * the way needs something else too (a key, a level), or an opener's room or item is out of reach.
 */
export function openerPlan(graph: RoomGraph, from: string, goals: string | Iterable<string>, who: Traveller, opts: RouteOptions = {}): Route | null {
  const goalList = typeof goals === "string" ? [goals] : [...goals];
  if (!graph.rooms.has(from) || isRoute(planRoute(graph, from, goalList, who, opts))) return null;
  const c = openerChain(graph, from, goalList, who, opts, new Set(who.opened ?? []), MAX_REMOTE_LOCKS);
  return c && { steps: [...c.steps], to: c.to, cost: c.cost };
}

/**
 * `openerPlan` for many goal sets from one room and character (the Travel overlay's rows,
 * SYS-platform-beta/nav-destinations-search-regression): the same answers, but the chains every row shares (the way to the
 * same lock's openers) are searched once. A search's first letter showed ~50 no-route rows a ~60-290 ms search each.
 */
export function openerPlanner(graph: RoomGraph, from: string, who: Traveller, opts: RouteOptions = {}): (goals: readonly string[]) => Route | null {
  const memo: ChainMemo = { chains: new Map(), trees: new Map() };
  return (goals) => {
    const goalList = [...goals];
    if (!graph.rooms.has(from) || chainRoute(graph, from, goalList, who, opts, memo)) return null;
    const c = openerChain(graph, from, goalList, who, opts, new Set(who.opened ?? []), MAX_REMOTE_LOCKS, memo);
    return c && { steps: [...c.steps], to: c.to, cost: c.cost };
  };
}

/**
 * `openerPlanner`'s shared work for one graph, character and options: `openerChain`'s answers by start, goals, opened locks
 * and budget, and whole route trees by start, leniency and the traveller's changing part (opened locks, adrift), which
 * answer the searches the chains make as `search` would (`routeIn`: same heap, same arrivals).
 */
export type ChainMemo = { chains: Map<string, Chain | null>; trees: Map<string, RouteTreeMaps> };

/** No option a route tree ignores (`routeTree` has no avoid lists or cost cap). */
const plainOpts = (opts: RouteOptions) => !opts.avoid && !opts.avoidExits && !opts.shut && opts.maxCost === undefined;

/**
 * `search(graph, from, goals, w, lenient, opts, waive)` for a traveller derived from the planner's own (`openerChain`
 * adds only opened locks and the adrift mark), from a shared tree when there is a memo and the options allow it.
 */
function chainSearch(graph: RoomGraph, from: string, goals: readonly string[], w: Traveller, lenient: 0 | 2, opts: RouteOptions, memo?: ChainMemo, waive?: typeof notNever): Route | null {
  if (!memo || !plainOpts(opts)) return search(graph, from, new Set(goals), w, lenient, opts, waive);
  const key = `${from}|${lenient}|${waive ? "w" : ""}|${w.adrift ? "a" : ""}|${[...(w.opened ?? [])].sort().join(",")}`;
  let tree = memo.trees.get(key);
  if (!tree) memo.trees.set(key, (tree = routeTree(graph, from, w, lenient, waive)));
  return routeIn(tree, from, goals);
}

/** `planRoute`'s route (no reason) through `chainSearch`. */
export function chainRoute(graph: RoomGraph, from: string, goals: readonly string[], who: Traveller, opts: RouteOptions, memo?: ChainMemo): Route | null {
  if (!memo) { const r = planRoute(graph, from, goals, who, opts); return isRoute(r) ? r : null; }
  if (!graph.rooms.has(from)) return null;
  if (goals.includes(from)) return { steps: [], to: from, cost: 0 };
  return chainSearch(graph, from, goals, atStart(graph, from, who), 0, opts, memo);
}

/** A route through remote locks, with the locks it opened and how many (`openerPlan`; also the way to an opener's room). */
type Chain = Route & { opened: ReadonlySet<string>; used: number };

/**
 * `openerPlan`'s rounds, from `from` with `opened` already open, opening at most `left` locks. An opener's room behind
 * another remote lock is reached by a chain of its own (SYS-platform-beta/travel-chained-remote-openers: the Treetops,
 * five openers each behind the next lock), which shares the cap.
 */
export function openerChain(graph: RoomGraph, from: string, goalList: readonly string[], who: Traveller, opts: RouteOptions, opened0: ReadonlySet<string>, left: number, memo?: ChainMemo): Chain | null {
  if (!memo) return chainOnce(graph, from, goalList, who, opts, opened0, left);
  const key = `${from}|${goalList.join(",")}|${[...opened0].sort().join(",")}|${left}`;
  let c = memo.chains.get(key);
  if (c === undefined) memo.chains.set(key, (c = chainOnce(graph, from, goalList, who, opts, opened0, left, memo)));
  return c;
}

function chainOnce(graph: RoomGraph, from: string, goalList: readonly string[], who: Traveller, opts: RouteOptions, opened0: ReadonlySet<string>, left: number, memo?: ChainMemo): Chain | null {
  const steps: RouteStep[] = [];
  let at = from;
  let cost = 0;
  let used = 0;
  let opened = new Set(opened0);
  while (used < left) {
    const w = atStart(graph, at, { ...who, opened });
    // The first lock on the way that waives every gate a plan could pass (`notNever`); any other gate on it must pass by
    // itself, checked by the legs.
    const waived = chainSearch(graph, at, goalList, w, 2, opts, memo, notNever);
    const found = waived && firstRemoteLock(graph, waived, opened);
    if (!found) return null;
    const { lock, through } = found;
    const budget = left - used - 1;
    const deeper = (here: string, to: string, ww: Traveller) => (budget > 0 ? openerChain(graph, here, [to], who, opts, new Set(ww.opened ?? []), budget, memo) : null);
    const legs = lock.toggle ? toggleLegs(graph, at, lock, through, w, opts) : lockLegs(graph, at, lock, w, opts, deeper, memo);
    if (!legs) return null;
    steps.push(...legs.steps);
    cost += legs.cost;
    at = legs.at;
    used += 1 + (legs.used ?? 0);
    opened = new Set([...opened, ...(legs.opened ?? []), lock.id]);
    const rest = chainRoute(graph, at, goalList, { ...who, opened }, opts, memo);
    if (rest) return { steps: [...steps, ...rest.steps], to: rest.to, cost: cost + rest.cost, opened, used };
  }
  return null;
}

type Legs = { steps: RouteStep[]; cost: number; at: string; opened?: ReadonlySet<string>; used?: number };

/**
 * The walk to each opener of a concealed exit in turn, typing its phrase there; the cheapest order when any order works. An
 * opener's room no plain route reaches is reached through the locks before it (`deeper`, travel-chained-remote-openers).
 */
/** A lever leg's step: the phrase typed in its room, flagged `clear` when its script refuses while a monster is here. */
function leverStep(o: RemoteOpener): RouteStep {
  const step: RouteStep = { from: o.at, to: o.at, command: o.phrase, kind: "lever" };
  if (o.needs?.some((n) => n.k === "nomonsters")) step.clear = true;
  return step;
}

/** Each graph's openers whose answer tells a hit (`Opener.said`), by the room and phrase they are typed as. */
const SAID = new WeakMap<RoomGraph, Map<string, Opener>>();

/**
 * The opener a step in place types, when it works by chance for this character and its answer tells whether it did: the runner
 * pulls it until it does (`SYS-platform-beta/nav-chance-lever-all-missed`), a planned lever and a loop's recorded one alike.
 */
export function chanceLever(graph: RoomGraph, step: RouteStep, who: Traveller): { said: string } | null {
  if (step.from !== step.to) return null;
  let known = SAID.get(graph);
  if (!known) {
    known = new Map();
    const add = (at: string, o: Opener) => { if (o.said) known!.set(`${at} ${o.phrase}`, o); };
    for (const [at, room] of graph.rooms) {
      for (const { gate } of room.exits) {
        if (gate?.k !== "hidden" && gate?.k !== "door") continue;
        for (const o of (gate.k === "hidden" ? gate.open : gate.lever) ?? []) add(at, o);
        for (const o of gate.remote?.via ?? []) add(o.at, o);
      }
    }
    SAID.set(graph, known);
  }
  const o = known.get(`${step.from} ${step.command.trim().toLowerCase()}`);
  const v = o && judgeOpener(o, who);
  return o?.said && v && "tries" in v && v.chance ? { said: o.said } : null;
}

function lockLegs(graph: RoomGraph, from: string, lock: RemoteLock, w: Traveller, opts: RouteOptions, deeper?: (here: string, to: string, w: Traveller) => Chain | null, memo?: ChainMemo): Legs | null {
  let best: Legs | null = null;
  for (const order of lock.anyOrder ? openerOrders(lock.via) : [lock.via]) {
    let here = from;
    let c = 0;
    let ww = w;
    let used = 0;
    const legs: RouteStep[] = [];
    for (const o of order) {
      // A script's phrase only once its tests pass; a chance one typed again in place (`judgeOpener`, owner s637).
      const v = judgeOpener(o, ww);
      if (!("tries" in v)) return null;
      const plain = chainRoute(graph, here, [o.at], ww, opts, memo);
      const chain = plain ? null : deeper?.(here, o.at, ww) ?? null;
      const leg = plain ?? chain;
      if (!leg) return null;
      if (chain) {
        ww = { ...ww, opened: chain.opened };
        used += chain.used;
      }
      legs.push(...leg.steps);
      // One whose answer tells a hit from a miss is one step, pulled until it works (`chanceLever`).
      for (let n = 0; n < (v.chance && o.said ? 1 : v.tries); n++) legs.push(leverStep(o));
      c += leg.cost + COST.lever * v.tries;
      here = o.at;
    }
    if (!best || c < best.cost) best = { steps: legs, cost: c, at: here, opened: new Set(ww.opened ?? []), used };
  }
  return best;
}

/**
 * A door a lever toggles (`nav-remote-door-toggles`): to the door, a try at it (a `probe` step: it may stand open, and the
 * runner then skips the lever), then the nearest lever this character can reach, and back to the door. Any one lever does
 * (the engine ignores the code). Ends at the door, so the rest of the route goes through it.
 */
function toggleLegs(graph: RoomGraph, from: string, lock: RemoteLock, through: RouteStep, w: Traveller, opts: RouteOptions): Legs | null {
  const door = through.from;
  const toDoor = planRoute(graph, from, door, w, opts);
  if (!isRoute(toDoor)) return null;
  let best: { steps: RouteStep[]; cost: number } | null = null;
  for (const o of lock.via) {
    // A toggle flips the door each time, so it is one step: a chance lever is pulled until it works (`chanceLever`), never past it.
    if (!("tries" in judgeOpener(o, w))) continue;
    const there = planRoute(graph, door, o.at, w, opts);
    const back = isRoute(there) ? planRoute(graph, o.at, door, w, opts) : null;
    if (!isRoute(there) || !back || !isRoute(back)) continue;
    const c = there.cost + COST.lever + back.cost;
    if (!best || c < best.cost) best = { steps: [...there.steps, leverStep(o), ...back.steps], cost: c };
  }
  if (!best) return null;
  const probe: RouteStep = { from: door, to: through.to, command: through.command, kind: "door", probe: true };
  return { steps: [...toDoor.steps, probe, ...best.steps], cost: toDoor.cost + COST.walk + best.cost, at: door };
}

/** The first concealed exit (or lever-toggled door) on a route that other rooms' phrases open, not yet opened on it, and its step. */
function firstRemoteLock(graph: RoomGraph, route: Route, opened: ReadonlySet<string>): { lock: RemoteLock; through: RouteStep } | null {
  for (const s of route.steps) {
    for (const e of movesOf(graph.rooms.get(s.from)!)) {
      const r = e.gate?.k === "hidden" || e.gate?.k === "door" ? e.gate.remote : undefined;
      if (r && exitLands(e) === s.to && !opened.has(r.id)) return { lock: r, through: s };
    }
  }
  return null;
}

/** A route, else one through levers in other rooms (`openerPlan`); the plain refusal when neither. */
export function routeOrLevers(graph: RoomGraph, from: string, goals: string[], who: Traveller, opts: RouteOptions): ReturnType<typeof planRoute> {
  const r = planRoute(graph, from, goals, who, opts);
  return isRoute(r) ? r : openerPlan(graph, from, goals, who, opts) ?? r;
}

/**
 * `lapNoWayRound` with a lap step through a remote lock taken by working its opener (`openerPlan`,
 * `SYS-platform-beta/nav-remote-openers-loops`): why the lap has no way round a step, or null.
 */
export function lapNoWay(graph: RoomGraph, steps: readonly RouteStep[], who: Traveller, opts: RouteOptions = {}): string | null {
  for (const s of steps) {
    if (!lapStepRefused(graph, s, who)) continue;
    const r = planRoute(graph, s.from, [s.to], who, opts);
    if (!isRoute(r) && !openerPlan(graph, s.from, [s.to], who, opts)) return r.why;
  }
  return null;
}

/**
 * Whether a run can still get past a refusal by itself, or nobody knows (`lapShut`): an unknown fact, or a lock some key opens
 * (its odds may be nil for a pick that the key makes needless).
 */
const mayPass = (exit: RoomExit, strict: { refused: string; unknown?: boolean }): boolean =>
  !!strict.unknown || ((exit.gate?.k === "door" || exit.gate?.k === "locked") && !!exit.gate.key);

/** One character's answers for `lapShut` on a map: who they are for, and why each refused step stays shut (null: it does not). */
interface ShutMemo { asked: Traveller; who: string; w: Traveller; steps: Map<string, string | null> }
/** The last character's only: a loop's answer does not change with the room, the purse or the pack, so a walk asks nothing again. */
const SHUT = new WeakMap<RoomGraph, ShutMemo>();

/** The traveller with all a run can get by itself granted, or left unknown (`lapShut`), and the answers kept for them. */
function shutMemo(graph: RoomGraph, who: Traveller): ShutMemo {
  const had = SHUT.get(graph);
  if (had?.asked === who) return had;
  const able: Traveller = { ...who, items: undefined, keptItems: undefined, copper: undefined, light: undefined, lamp: undefined, drops: true, jumps: true, casts: true };
  const key = JSON.stringify(able, (_, v: unknown) => (v instanceof Set || v instanceof Map ? [...v] : v));
  if (had?.who === key) { had.asked = who; return had; }
  const opened = new Set(who.opened ?? []);
  for (const lock of remoteLocks(graph)) {
    const works = (o: RemoteOpener) => { const v = judgeOpener(o, able); return "tries" in v || "unknown" in v; };
    if (lock.toggle ? lock.via.some(works) : lock.via.every(works)) opened.add(lock.id);
  }
  const memo: ShutMemo = { asked: who, who: key, w: { ...able, opened }, steps: new Map() };
  SHUT.set(graph, memo);
  return memo;
}

/**
 * Why no errand ever gets this character round a lap, or null (SYS-platform-beta/nav-lap-door-odds-before-fetch,
 * nav-suggested-stops-at-locked-door): a step that stays refused, with no way round, once all a run can get by itself is granted:
 * any item, coins, a light, a jump, drop or cast the player may allow, every opener elsewhere it may work. What a run gets is
 * left unknown here, and an unknown fact never refuses, so a lap this names is one `lapNoWay` refuses after any key fetch.
 */
export function lapShut(graph: RoomGraph, steps: readonly RouteStep[], who: Traveller): string | null {
  const memo = shutMemo(graph, who);
  for (const s of steps) {
    const key = stepKey(s);
    let why = memo.steps.get(key);
    if (why === undefined) memo.steps.set(key, (why = stepShut(graph, s, memo.w)));
    if (why) return why;
  }
  return null;
}

/** Who the kept `lapShut` answers are for: the same object as long as they still hold, so asking ahead starts over only on a new one. */
export const lapShutWho = (graph: RoomGraph, who: Traveller): object => shutMemo(graph, who);

/** Whether `lapShut` answers this lap without a search: the overlay's idle warm-up passes such a row over. */
export function lapShutKnown(graph: RoomGraph, steps: readonly RouteStep[], who: Traveller): boolean {
  const memo = shutMemo(graph, who);
  for (const s of steps) {
    const why = memo.steps.get(stepKey(s));
    if (why === undefined && lapStepRefused(graph, s, memo.w)) return false;
    if (why) return true;
  }
  return true;
}

function stepShut(graph: RoomGraph, s: RouteStep, w: Traveller): string | null {
  const why = lapStepRefused(graph, s, w);
  if (!why) return null;
  const exit = lapExit(graph, s)!;
  if (mayPass(exit, judgeExit(exit, w) as { refused: string; unknown?: boolean })) return null;
  return search(graph, s.from, new Set([s.to]), atStart(graph, s.from, w), 2, {}, mayPass) ? null : why;
}
