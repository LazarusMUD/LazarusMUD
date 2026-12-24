import type { RoomGraph } from "@lazarus/automation/model/stream/room-graph";
import { distancesFrom, isRoute, judgeExit, planRoute, type Traveller } from "@lazarus/automation/nav/route";
import { hardRooms, type Generated, type GenerateRequest } from "@lazarus/automation/nav/generate";
import { surelyEvil } from "@lazarus/automation/nav/alignment";
import { meanRound } from "@lazarus/automation/nav/catalog";
import { roomsOfMonsters, type HeavyWho } from "@lazarus/automation/nav/heavyRound";
import { bandsOf } from "@lazarus/automation/nav/runFights";
import { crossingHp, roomsOfSpells, type RoomHurtsFile } from "@lazarus/automation/nav/roomHurts";
import { loopTrainers, planLoops, type PlanCatalog } from "@lazarus/automation/nav/planLoops";

/**
 * The bots' loop planner (ADR-0029 decision 3, SYS-platform-beta/bots-planner-worker): `nav/planLoops.ts` behind a cache,
 * run in its own worker (`worker.ts` role "planner") so a slow plan (p95 650 ms on the Mac, ~2 s on the VPS) never delays
 * a runner's frame. Transport-free: the worker entry or a test calls `plan`.
 *
 * The cache key holds everything an answer depends on, so a hit is the answer a fresh plan would give from that region:
 * - the request itself (band, area, seed, budget);
 * - the start region: the spawn area of `here`, else its map (`regionOf`); `exact` asks keep the room itself;
 * - what a bot let in to fight in rooms that hurt can pay for the walk, and its guard (`crossing`, without `hurts`);
 * - the room spells that hurt a bot (`hurts`);
 * - the trainers the lap should be near (class and next level, `loopTrainers`);
 * - how every exit that can stop someone judges this traveller (`gateKey`). The route search reads the traveller only
 *   through `judgeExit`, so two travellers whose gated exits all judge alike route alike, whatever else they carry
 *   (an item no gate names, coins past every toll, HP past every fall).
 * One worker plans one data build: the engine starts a new one with new data, so the build needs no place in the key.
 *
 * A region hit is checked from the real room: when the first lap can't be reached from `here`, the plan is made again
 * with the room as the region (`exact`), and that answer is cached under its own key.
 */
export interface PlanAsk {
  req: GenerateRequest;
  here: string;
  who: Traveller;
  /** A bot's: the room spells that hurt it, by id (`hurtingSpells`). No route or lap enters their rooms. */
  hurts?: number[];
  /** A bot's: the monsters too heavy for it even at full HP (`tooHeavy`). No route or lap enters their rooms. */
  heavy?: number[];
  /**
   * A bot's: the HP a walk to a lap may cost it (`Planner.crossCost`), the spells that hurt it and what guards it from blows. A lap beyond a dearer walk is not offered.
   * Without `hurts` (let in to fight in their rooms) its laps stay as near as that HP pays for.
   */
  crossing?: { hurts: number[]; hp: number; guard?: HeavyWho };
  /** Key the cache on the room itself, not its region. */
  exact?: boolean;
}

export interface PlanAnswer {
  result: Generated[] | { why: string };
  /** "hit": from the cache; "plan": planned now; "exact": a region hit that didn't reach, planned again from the room. */
  source: "hit" | "plan" | "exact";
  ms: number;
  /** The way to these laps crosses the rooms that hurt: the best lap's experience a minute without crossing (null: no lap) and beyond. */
  across?: Across;
  /** No lap in reach of a bot walled in by rooms that hurt: the cheapest way out it survives (`Planner.wayOut`). */
  out?: WayOut;
}

/** `path`: the rooms entered, `goal` the last. `hp`: the likely cost of its worst stretch between rooms that don't hurt. `lap`: a lap starts there; else it only gets off ground that hurts. */
export interface WayOut { goal: string; path: string[]; hp: number; lap: boolean }

export interface Across { here: number | null; beyond: number; /** The HP the walk is likely to cost. */ hp?: number }

/** `beyond`: the laps past the rooms that hurt, worth a crossing; whether this bot can pay for one is judged at each ask. */
type Kept = Pick<PlanAnswer, "result" | "out"> & { beyond?: { laps: Generated[]; here: number | null } };

/**
 * A lap is poor when one beyond the rooms that hurt gives at least this many times its experience (`LoopWhy.exp`). Asked only
 * where the bot has no lap, or is walled in: more rooms lie beyond than it can walk to without crossing.
 */
// cap: safety: `exp` is the most a lap can give, so a small lead is noise and not worth the HP of a crossing
export const POOR_LAP = 2;

/** The most of a bot's full HP one stretch of a way out may cost it: it rests to full before each (`crossingNext`). */
// cap: safety: leaves the 25% mark it runs at (`runBelow`)
export const OUT_SHARE = 0.75;

/** The rounds of its monsters a bot takes for each room it walks into: most rooms hold nothing, a met one costs a whole fight. */
// cap: safety: measured over 248,267 rooms bots walked (s880b/both seeds 877-880, s877i/both seeds 877-882): they lost 0.099 of a room's average
// round (`meanRound`) in each of 822 hurting rooms, 0.095 in each of 247,445 others
export const ROUNDS_A_ROOM = 0.1;

/** Whether a lap gives this bot anything: 0 is a lap of monsters it does not fight (`lapFoes`); no figure is not 0. */
export const earns = (l: Generated): boolean => l.why.exp !== 0;
/** The laps that earn, or all of them when none does. */
const earning = (result: PlanAnswer["result"]): PlanAnswer["result"] => (Array.isArray(result) && result.some(earns) ? result.filter(earns) : result);

const bestExp = (laps: Generated[]) => Math.max(...laps.map((l) => l.why.exp ?? 0));

/** Answers kept, oldest dropped first. A key is small; an answer is up to three laps of steps. */
// cap: internal 512 plan answers kept, of up to three laps of steps each, so memory stays under a few MB
export const PLAN_CACHE_MAX = 512;

export class Planner {
  private readonly cache = new Map<string, Kept>();
  /** Every exit that can refuse someone, judged once per traveller for the key. */
  private readonly gated: { from: string; exit: Parameters<typeof judgeExit>[0] }[] = [];

  constructor(
    private readonly graph: RoomGraph,
    private readonly catalog: PlanCatalog | null,
    private readonly now: () => number = () => performance.now(),
    private readonly hurts: RoomHurtsFile | null = null,
  ) {
    for (const room of graph.rooms.values()) {
      for (const exit of [...room.exits, ...(room.commands ?? [])]) if (exit.gate || exit.roomMax !== undefined) this.gated.push({ from: room.key, exit });
    }
  }

  get size(): number {
    return this.cache.size;
  }

  plan(ask: PlanAsk): PlanAnswer {
    const t0 = this.now();
    const done = (kept: Kept, source: PlanAnswer["source"]): PlanAnswer => ({ ...this.offer(kept, ask), source, ms: Math.round((this.now() - t0) * 10) / 10 });
    const exactKey = this.key(ask, true);
    const key = ask.exact ? exactKey : this.key(ask, false);
    const hit = this.cache.get(key);
    if (hit) {
      this.touch(key, hit);
      if (ask.exact || this.reaches(hit.result, ask)) return done(hit, "hit");
    }
    const exactHit = this.cache.get(exactKey);
    if (exactHit) return this.touch(exactKey, exactHit), done(exactHit, "hit");
    const fresh = this.fresh(ask);
    // Laps beyond a crossing are this room's own: another room of the region may not be walled in.
    // So is a last refusal: a neighbour may have a way out this room has not.
    this.store(hit || fresh.beyond || (this.lastAsk(ask) && !Array.isArray(fresh.result)) ? exactKey : key, fresh);
    return done(fresh, hit ? "exact" : "plan");
  }

  /** The laps to be had without crossing a room that hurts; from ground walled in by them with a poor lap or none, those beyond. */
  private fresh(ask: PlanAsk): Kept {
    const shut = this.shutRooms(ask);
    const plan = (reach?: Map<string, number>) => earning(planLoops(ask.req, this.catalog, this.graph, ask.here, ask.who, shut, reach));
    if (!this.hurts || !ask.hurts?.length) {
      const result = plan(ask.crossing ? this.payable(ask) : undefined);
      const out = !Array.isArray(result) && this.lastAsk(ask) ? this.wayOut(ask) : null;
      return { result, ...(out ? { out } : {}) };
    }
    const near = distancesFrom(this.graph, ask.here, ask.who, { avoid: this.allShut(ask) });
    const here = { result: plan(near) };
    const own = Array.isArray(here.result) ? bestExp(here.result) : null;
    const open = distancesFrom(this.graph, ask.here, ask.who, { avoid: this.allShut({ ...ask, hurts: [] }) });
    if (own !== null && open.size <= 2 * near.size) return here;
    for (const r of near.keys()) open.delete(r);
    const beyond = plan(open);
    if (!Array.isArray(beyond)) return here;
    // Only laps worth the crossing: the first of three is often poorer than the one here.
    const worth = own === null ? beyond : beyond.filter((l) => (l.why.exp ?? 0) >= POOR_LAP * Math.max(1, own));
    return worth.length ? { ...here, beyond: { laps: worth, here: own } } : here;
  }

  /** A bot's ask with every rule it may give up given up. A start pocket's bot never leaves it for a lap. */
  private lastAsk(ask: PlanAsk): boolean {
    return !!this.hurts && !!ask.crossing && !ask.hurts?.length && !ask.heavy?.length && !ask.req.pocket;
  }

  /**
   * The cheapest way, in HP, to a lap that goes round the rooms that hurt; with none, off the ground that hurts it. The rooms over
   * its hit cap stay shut. It rests to full wherever the ground doesn't hurt, so each stretch between such rooms is paid by itself.
   */
  private wayOut(ask: PlanAsk): WayOut | null {
    const { hurts } = ask.crossing!;
    const most = (ask.who.maxHp ?? 0) * OUT_SHARE;
    if (!(most > 0)) return null;
    const hot = roomsOfSpells(this.hurts!, hurts);
    const cost = this.crossCost(ask);
    const cameFrom = new Map<string, string>();
    // HP first, steps only between ways that cost the same: 1,000 steps weigh as much as 1 HP.
    const far = distancesFrom(this.graph, ask.here, ask.who, { avoid: this.allShut(ask), price: (r) => (cost.get(r) ?? 0) * 1000, cameFrom });
    const stretch = new Map([[ask.here, 0]]);
    const worst = new Map([[ask.here, 0]]);
    const reach = new Map<string, number>();
    for (const [r, at] of [...far].sort((a, b) => a[1] - b[1])) {
      const from = cameFrom.get(r);
      if (r !== ask.here && from !== undefined) {
        const hp = cost.has(r) ? stretch.get(from)! + cost.get(r)! : 0;
        stretch.set(r, hp);
        worst.set(r, Math.max(worst.get(from)!, hp));
      }
      if ((worst.get(r) ?? Infinity) <= most) reach.set(r, at);
    }
    const laps = planLoops(ask.req, this.catalog, this.graph, ask.here, ask.who, hot, reach);
    const lap = Array.isArray(laps) ? laps[0]?.steps[0]?.from : undefined;
    // `reach` is in cost order, so its first room that doesn't hurt is the cheapest to get to.
    const goal = lap ?? (hot.has(ask.here) ? [...reach.keys()].find((r) => !hot.has(r)) : undefined);
    if (goal === undefined || goal === ask.here || !reach.has(goal)) return null;
    const path: string[] = [];
    for (let r = goal; r !== ask.here; r = cameFrom.get(r)!) path.unshift(r);
    return { goal, path, hp: Math.ceil(worst.get(goal)!), lap: lap !== undefined };
  }

  /** What this bot gets of a kept answer: the laps beyond when it can pay for the walk there, else those here. */
  private offer({ result, beyond, out }: Kept, ask: PlanAsk): Pick<PlanAnswer, "result" | "across" | "out"> {
    const paid = beyond && this.paid(beyond.laps, ask);
    return beyond && paid?.laps.length ? { result: paid.laps, across: { here: beyond.here, beyond: bestExp(paid.laps), hp: paid.hp } } : { result, ...(out ? { out } : {}) };
  }

  /** The rooms a bot let in to fight in rooms that hurt can walk to for its HP: all it reaches round them, and as far again as it could pay for if every room on the way hurt. */
  private payable(ask: PlanAsk): Map<string, number> {
    const { hurts, hp } = ask.crossing!;
    const reach = distancesFrom(this.graph, ask.here, ask.who, { avoid: this.allShut({ ...ask, hurts }) });
    const cost = this.crossCost(ask);
    let worst = 0;
    for (const [room, steps] of [...distancesFrom(this.graph, ask.here, ask.who, { avoid: this.allShut(ask) })].sort((a, b) => a[1] - b[1])) {
      worst = Math.max(worst, cost.get(room) ?? 0);
      if (steps * worst > hp) break;
      reach.set(room, steps);
    }
    return reach;
  }

  /** The laps whose walk costs no more than the bot has to spare, and the most such a walk costs. */
  private paid(laps: Generated[], ask: PlanAsk): { laps: Generated[]; hp: number } {
    const { crossing } = ask;
    if (!crossing || !this.hurts) return { laps, hp: 0 };
    const avoid = this.allShut({ ...ask, hurts: [] });
    const cost = this.crossCost(ask);
    const costs = laps.map((l) => {
      const way = planRoute(this.graph, ask.here, l.steps.map((s) => s.from), ask.who, { avoid });
      return isRoute(way) ? way.steps.reduce((hp, s) => hp + (cost.get(s.to) ?? 0), 0) : Infinity;
    });
    const kept = laps.filter((_, i) => costs[i] <= crossing.hp);
    return { laps: kept, hp: Math.max(0, ...costs.filter((c) => c <= crossing.hp)) };
  }

  /** The HP each room that hurts this bot is likely to cost it on a walk: the room's own spell, and the fights met there. */
  private crossCost({ crossing }: PlanAsk): Map<string, number> {
    const { hurts, guard = {} } = crossing!;
    const table = this.catalog?.spawnTable;
    const rounds = new Map<number, number>();
    const round = (m: number) => {
      const { calm, deals } = table!.monsters[m]!;
      if (!rounds.has(m)) rounds.set(m, calm || !deals ? 0 : meanRound(deals, guard) ?? 0);
      return rounds.get(m)!;
    };
    const fights = (room: string) => {
      const set = table?.sets[table.rooms[room] ?? -1];
      return set ? ROUNDS_A_ROOM * set.m.reduce((sum, m, i) => sum + round(m) * (set.w?.[i] ?? 1 / set.m.length), 0) : 0;
    };
    return new Map([...roomsOfSpells(this.hurts!, hurts)].map((r) => [r, crossingHp(this.hurts!, hurts, [r]) + fights(r)]));
  }

  /** Every room its routes go round: `shutRooms` and the ones over its hit cap. */
  private allShut(ask: PlanAsk): ReadonlySet<string> {
    const table = this.catalog?.spawnTable;
    return new Set([...(ask.req.maxHit !== undefined && table ? hardRooms(table, ask.req.maxHit) : []), ...(this.shutRooms(ask) ?? [])]);
  }

  /** The rooms this bot's plan goes round: the ones that hurt it and the ones whose monsters are too heavy for it. */
  private shutRooms(ask: PlanAsk): ReadonlySet<string> | undefined {
    const hurt = this.hurts && ask.hurts?.length ? roomsOfSpells(this.hurts, ask.hurts) : undefined;
    const table = this.catalog?.spawnTable;
    const heavy = table && ask.heavy?.length ? roomsOfMonsters(table, ask.heavy) : undefined;
    return hurt && heavy ? new Set([...hurt, ...heavy]) : hurt ?? heavy;
  }

  /** The cache key (see the class note). Exported shape for tests: `key(ask, exact)`. */
  key(ask: PlanAsk, exact: boolean): string {
    const { req, who } = ask;
    // Every field the request carries, in a fixed order (a field added to GenerateRequest joins the key by itself).
    const request = JSON.stringify(Object.entries(req).filter(([, v]) => v !== undefined).sort(([a], [b]) => a.localeCompare(b)));
    const region = exact ? `room:${ask.here}` : regionOf(this.catalog, this.graph, ask.here);
    const trainers = this.catalog ? loopTrainers(this.catalog, who).join(",") : "";
    return `${request}#${region}#${trainers}#${this.gateKey(who)}${surelyEvil(bandsOf(who)) ? "#evil" : ""}${ask.hurts?.length ? `#${ask.hurts.join(",")}` : ""}${ask.heavy?.length ? `#h${ask.heavy.join(",")}` : ""}${ask.crossing && !ask.hurts?.length ? `#f${Math.floor(ask.crossing.hp)}:${ask.crossing.hurts.join(",")}:${JSON.stringify(ask.crossing.guard ?? {})}` : ""}`;
  }

  /** How each gated exit judges `who`, at each leniency the route search uses: the traveller's whole effect on a route. */
  gateKey(who: Traveller): string {
    let h = 0x811c9dc5;
    const mix = (s: string) => {
      for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 0x01000193);
    };
    for (const { exit } of this.gated) for (const lenient of [0, 1, 2] as const) mix(JSON.stringify(judgeExit(exit, who, lenient)));
    return (h >>> 0).toString(36);
  }

  /** A region answer fits this room when its first lap's start can be walked to from it (a "why" always fits). */
  private reaches(result: PlanAnswer["result"], ask: PlanAsk): boolean {
    if (!Array.isArray(result) || result.length === 0) return true;
    const start = result[0].steps[0]?.from;
    // A bot's hit cap routes round its hard rooms (`hardRooms`) and its hurting ones, so the region answer must be reachable that way too.
    const avoid = this.allShut(ask);
    const round = avoid.size ? { avoid } : {};
    return !start || start === ask.here || isRoute(planRoute(this.graph, ask.here, start, ask.who, round));
  }

  private touch(key: string, value: Kept): void {
    this.cache.delete(key);
    this.cache.set(key, value);
  }

  private store(key: string, value: Kept): void {
    this.touch(key, value);
    while (this.cache.size > PLAN_CACHE_MAX) this.cache.delete(this.cache.keys().next().value!);
  }
}

/** The start region: the spawn area of the room (`SpawnTable` sets), else its map number. */
export function regionOf(catalog: PlanCatalog | null, graph: RoomGraph, here: string): string {
  const table = catalog?.spawnTable;
  const set = table?.rooms[here];
  if (table && set !== undefined) return `area:${table.areas[table.sets[set].a]}`;
  return `map:${graph.rooms.get(here)?.map ?? "?"}`;
}
