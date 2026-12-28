/**
 * The loop generator (`SYS-platform-beta/nav-loop-generator`, spec `mmud/docs/systems/client-navigation.md` §16 "Loop
 * generator"). Builds a loop on demand from the data, with no AI: rooms whose spawns fit a level band (the catalogue's
 * spawn table, read as the loop catalogue reads it, with its calibration), grouped into clusters, the best-served cluster
 * near a bank, a temple and a trainer, toured in a closed lap with the route search (gates included) within a step budget.
 * Owner ruling (a) 2026-11-01: spawn tables and monster data are community knowledge, so the generator may use them.
 * Client only (ADR-0021): the result is an ordinary loop the runner walks like any other, and it explains its picks.
 */

import { exitLands, movesOf, type RoomExit, type RoomGraph } from "../model/stream/room-graph.js";
import { meanRound, type SpawnTable } from "./catalog.js";
import { listedRooms } from "./listedRooms.js";
import { DEFAULT_CROWD_CAP } from "./crowd.js";
import { judgeAlignment, type EvilBand } from "./alignment.js";
import { bandsOf, lapFoes, type LapFoes, type LapWalker } from "./runFights.js";
import type { CommandNeed } from "./gates.js";
import { CHARM_NEVER, statLevel, type LoopEntry } from "./loops.js";
import { costHome, distancesFrom, isRoute, judgeExit, planRoute, type RouteStep, type Traveller } from "./route.js";
import { betterTour } from "./tourOrder.js";

export interface GenerateRequest {
  /** The level band the monsters should fit. */
  min: number;
  max: number;
  /** Only rooms in this area; any area when absent or "". */
  area?: string;
  /**
   * With `area`: these rooms of other areas too. A starter lap with too few rooms in its own area crosses into the rooms next
   * to it (the Newhaven Arena and the Dungeon's Entrance and Small Cavern; `client-area-label-names`, owner s474).
   */
  with?: readonly string[];
  /** The most a lap may cost, in route steps (`route.ts` costs: a door or a search counts a little more). */
  budget: number;
  /**
   * Start from a monster ("rocs": the rooms that spawn it) or an area ("slums": a loose match on area names) instead of every
   * room in the band (`SYS-platform-beta/nav-loop-builder`, owner s455). Too few rooms there: the lap grows into
   * neighbouring rooms that fit the band, and says so.
   */
  seed?: string;
  /** With a monster seed: also rooms of monsters close to it in experience, hit points and damage (`SIMILAR`). */
  similar?: boolean;
  /**
   * Stay in the level-gated pocket the player stands in while its gate lets the player's level in: the band becomes the
   * gate's and only the pocket's rooms go on the lap (`planLoops`). A bot levels on the Newhaven island (arena and
   * Dungeon, gate levels 1-3) before it borrows the skiff (SYS-platform-beta/bots-newhaven-arena-first, owner s504).
   */
  pocket?: boolean;
  /** Only these rooms may go on the lap as rooms that fit (set by `planLoops` for `pocket`). */
  within?: readonly string[];
  /**
   * No lap room with a monster above this level (its own level, not one a gate holds it to). `pocket` (bots) sets it to the
   * bot's level plus `BOT_TOP_GAP` (planLoops.ts; owner s510: the Newhaven Arena's cave bear, level 6, waits for a level-3 bot).
   */
  top?: number;
  /**
   * No lap room with a monster that attacks on sight whose hardest blow (`SpawnTable` monsters' `hit`; one without the data is
   * let on) is over this, and no route through one either (`hardRooms`): the walk to the lap and its corridor rooms go round
   * (owner s517).
   * Bots set it to 40% of their most HP, 50% in the start pocket (engine platform/bots/governor.ts `botMaxHit`; owner s514, s516,
   * `SYS-platform-beta/bots-class-aware-loops`): a 31-HP level-2 priest skips the cave bear (18), a warrior with the HP doesn't.
   * The same data the loop maker rates loops from; vanilla players read it in MMUD Explorer (owner s514).
   */
  maxHit?: number;
}

export interface GenerateContext {
  graph: RoomGraph;
  table: SpawnTable;
  /** The player's room: the loop must be reachable from it. */
  here: string;
  who: Traveller;
  /** Rooms no route enters and no lap holds, beside the hit cap's (a bot's hurting rooms, `nav/roomHurts.ts`). */
  avoid?: ReadonlySet<string>;
  /** Rooms of each service the lap should be near: banks, temples, and trainers for this character's next level. */
  banks: readonly string[];
  temples: readonly string[];
  trainers: readonly string[];
  /** A service room's name for the explanation (the bank's, shop 8); the graph's room name when absent. */
  serviceName?: (room: string) => string | undefined;
  /** `distancesFrom(graph, here, who)`, when the caller already has it (`starterLoops` asks once per band). */
  reach?: ReadonlyMap<string, number>;
  /** Rooms too dark to see in without a light (`NavCatalog.dark`), for `LoopWhy.dark`; none when absent. */
  dark?: ReadonlySet<string>;
  /** Each dark room's own light (`NavCatalog.darkLight`), for `LoopWhy.darkest`; absent in an older catalogue. */
  darkLight?: ReadonlyMap<string, number>;
}

/** The lowest light among these dark rooms (`GenerateContext.darkLight`); undefined with none known. */
export function darkestOf(keys: readonly string[], light: ReadonlyMap<string, number> | undefined): number | undefined {
  const lights = keys.flatMap((k) => (light?.has(k) ? [light.get(k)!] : []));
  return lights.length ? Math.min(...lights) : undefined;
}

export type ServiceKind = "bank" | "temple" | "trainer";

/** A lap's nearest service of one kind. */
export interface LoopService {
  kind: ServiceKind;
  name: string | null;
  steps: number | null;
  /** Nearer ones past an alignment gate, nearest first, each with the evil points its way admits. Absent: none. */
  gated?: { name: string; steps: number; evil: EvilBand }[];
}

/** Every alignment gate's own range of evil points on the map, each once: the ways `LoopService.gated` is searched by. */
export function alignmentRanges(graph: RoomGraph): EvilBand[] {
  const out = new Map<string, EvilBand>();
  for (const room of graph.rooms.values()) {
    for (const { gate } of movesOf(room)) if (gate?.k === "alignment") out.set(`${gate.min}:${gate.max}`, [gate.min, gate.max]);
  }
  return [...out.values()];
}

/**
 * One kind's service for the card: `open`, the nearest with no alignment gate judged open, and of the ways through one
 * (`through`, a find for each range) only those nearer than it.
 */
export function loopService(kind: ServiceKind, open: { room: string; cost: number } | undefined, through: readonly { evil: EvilBand; near: { room: string; cost: number } | undefined }[], nameOf: (room: string) => string): LoopService {
  const gated = through
    .flatMap(({ evil, near }) => (near && (!open || near.cost < open.cost) ? [{ name: nameOf(near.room), steps: Math.round(near.cost), evil }] : []))
    .sort((a, b) => a.steps - b.steps || a.evil[0] - b.evil[0]);
  return { kind, name: open ? nameOf(open.room) : null, steps: open ? Math.round(open.cost) : null, ...(gated.length ? { gated } : {}) };
}

/**
 * The services as this character has them (`SYS-platform-beta/nav-card-temple-alignment-gate`): a way its alignment surely
 * shuts is left out. An alignment not known counts as 0 evil points, what a new character has.
 */
export function servicesFor(services: readonly LoopService[], who: Pick<Traveller, "evil" | "evilBands">): { kind: ServiceKind; name: string | null; steps: number | null }[] {
  const bands = bandsOf(who) ?? [[0, 0] as const];
  return services.map(({ kind, name, steps, gated }) => {
    const way = gated?.find((g) => judgeAlignment(bands, g.evil[0], g.evil[1]) !== "closed");
    return way ? { kind, name: way.name, steps: way.steps } : { kind, name, steps };
  });
}

/** The card's summary for this character: written for 0 evil points, its service sentences are told anew (`servicesFor`). */
export function summaryFor(why: Pick<LoopWhy, "summary" | "services">, who: Pick<Traveller, "evil" | "evilBands">): string {
  return why.summary.replace(servicesWords(servicesFor(why.services, {})), () => servicesWords(servicesFor(why.services, who)));
}

/** Why a generated loop is what it is: shown on its confirmation, kept with the saved loop. */
export interface LoopWhy {
  request: GenerateRequest;
  /** Monster levels are CharmLvl + `offset`, read from game data (`DEFAULT_CALIBRATION`). */
  calibration: SpawnTable["calibration"];
  /** The cluster the lap tours, in a sentence, and how many clusters were weighed. */
  summary: string;
  clusters: number;
  /**
   * Every room the lap passes, in lap order: why it is there. A catalogue loop leaves it out (nav.json keeps only
   * `request.within`); the card builds it with `lapWhyRooms` (nav/families.ts).
   */
  rooms?: { key: string; name: string; fits: boolean; why: string }[];
  /**
   * The monsters expected, most rooms first. `level` null: one with no level (CharmLvl 0 or 99+), not judged against the
   * band, unless it is a boss (`BOSS_EXP`), which keeps its room off the lap.
   */
  monsters: { name: string; level: number | null; rooms: number }[];
  /** The lap's gates and special moves, each with the room it is taken from. */
  gates: { from: string; command: string; what: string }[];
  /**
   * The nearest bank, temple and trainer from the lap's first room; null steps: none within reach. Read through
   * `servicesFor`: the card is shared by every character, and `gated` holds the ways only some alignments may take.
   */
  services: LoopService[];
  /**
   * How many of the lap's fitting rooms are too dark to see in without a light: the card says so and the runner warns
   * when it walks into one (`SYS-platform-beta/nav-dark-loop-light`, owner s469). Absent: none, or an older loop.
   */
  dark?: number;
  /**
   * The darkest of those rooms' own light (under `DARK_BELOW`): the card judges it against the character's sight and lamp
   * (`darkNote`; `SYS-platform-beta/nav-loop-dark-note-sight`). Absent: no dark rooms, or an older loop.
   */
  darkest?: number;
  /**
   * The most monsters a minute the lap's fitting rooms can make for one character (`SpawnTable.supply`, catalog
   * `roomSupply`); absent with an older catalogue.
   */
  supply?: number;
  /**
   * The experience a minute the lap gives one character of its level (`lapEarns`), the time to walk, to kill what it meets and
   * to rest after it counted (`SYS-platform-beta/loop-coverage-talk`, owner s555: rank laps by experience). Used
   * to order laps, never shown; absent with an older catalogue or no experience data.
   */
  exp?: number;
  /**
   * The lowest character level that can lose what the lap's ordinary fight costs and still walk away (`lapFightsFrom`,
   * `SYS-platform-beta/nav-suggested-deadly-top`): under it, the Suggested list puts the lap after every other. Never shown;
   * absent with an older catalogue.
   */
  fightsFrom?: number;
  /** The lowest level a full caster can walk the lap at (`lapFrailFrom`): under it, its Suggested list puts the lap last. Never shown; absent with an older catalogue or when nothing on the lap attacks first. */
  frailFrom?: number;
  /**
   * A starter lap under `STARVED_SUPPLY` that no free neighbour could grow (`SYS-platform-beta/nav-loop-small-area-audit`):
   * the Suggested list puts it after the others, and `better` names a lap of the same band a short walk away.
   */
  starved?: { better?: { name: string; steps: number } };
  /** A catalogue family loop (`nav/families.ts`, `SYS-platform-beta/nav-loop-families`): its range, rare monsters, boss, approach. */
  family?: import("./families.js").FamilyWhy;
}

/** The Make a loop form's lap length (route steps) to start from. */
export const DEFAULT_BUDGET = 60;

/** The default band for a character: two levels either side, from 1. */
export function defaultBand(level: number): { min: number; max: number } {
  return level > 0 ? { min: Math.max(1, level - 2), max: level + 2 } : { min: 1, max: 5 };
}

export interface Generated {
  steps: RouteStep[];
  area: string;
  /** The seed's name for the loop's name ("Roc"), when the lap started from a monster. */
  label?: string;
  level: { min: number; max: number };
  monsters: string[];
  why: LoopWhy;
}

/** A room fits when its monsters' median level is in the band and none is more than this far over it. */
export const OVER_BAND = 5;
/**
 * A boss: a monster with no CharmLvl level (0 or 99+) worth more than this many times the experience of the room's levelled monsters (the
 * Graveyard's gravedigger, 1,500 beside 55; the Labyrinth's gigantic black ooze, 9,075 beside 300). With no level the band
 * can't judge it, so its room is left off the lap (`SYS-platform-beta/nav-starter-loop-dangers`, owner s468).
 */
export const BOSS_EXP = 4;
/** Clusters toured and weighed, biggest first. */
const CLUSTERS_TRIED = 8;
/** How far to look for a bank, temple and trainer from a cluster. */
export const SERVICE_REACH = 400;
/** A service not within reach costs the cluster this many steps in the ranking. */
const MISSING_SERVICE = SERVICE_REACH;
/** A fitting room on the lap is worth this many steps of service distance in the ranking. */
const ROOM_WORTH = 15;
/** A seeded lap with fewer rooms than this grows into neighbouring rooms that fit the band. */
// cap: measured s807 sweep (mmud/docs/unsourced-rules.md "Measured s807"): 1-5 change nothing in the shipped catalogue
export const GROW_MIN = 3;
/** How many moves out from the seed rooms the growth looks. */
export const GROW_DEPTH = 8;
/** "Similar" monsters: experience, hit points and top damage each within this factor of the named one. */
export const SIMILAR = 1.3;

const words = (t: string) => t.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim().split(" ").filter(Boolean);
/** A typed word's forms: as typed, and without a plural ending ("rocs" → "roc", "wolves" → "wolf"). */
const forms = (w: string) => [w, w.replace(/s$/, ""), w.replace(/es$/, ""), w.replace(/ves$/, "f")];
/** Whether `name` holds the typed words in order, each in one of its forms. */
function holds(name: string, typed: readonly string[]): boolean {
  const n = words(name);
  for (let i = 0; i + typed.length <= n.length; i++) if (typed.every((w, j) => forms(w).includes(n[i + j]))) return true;
  return false;
}

export type Seed =
  | { kind: "monster"; label: string; monsters: ReadonlySet<number>; named: readonly string[]; similar: readonly string[] }
  | { kind: "area"; label: string; areas: ReadonlySet<string> };

/**
 * What a typed seed names: an area whose name is exactly the text, else monsters whose names hold the typed words ("rocs":
 * roc, roc hatchling; not crocodile), else areas whose names hold them. Null when nothing matches.
 */
export function resolveSeed(table: SpawnTable, text: string, similar = false): Seed | null {
  const typed = words(text);
  if (typed.length === 0) return null;
  const exact = table.areas.filter((a) => words(a).join(" ") === typed.join(" "));
  if (exact.length) return { kind: "area", label: exact[0], areas: new Set(exact) };
  const named = new Set<number>();
  table.monsters.forEach((m, i) => { if (holds(m.name, typed)) named.add(i); });
  if (named.size) {
    const all = new Set(named);
    const near = (a?: number, b?: number) => a !== undefined && b !== undefined && a > 0 && b > 0 && Math.max(a, b) / Math.min(a, b) <= SIMILAR;
    if (similar) {
      table.monsters.forEach((m, i) => {
        if (all.has(i) || monsterLevel(table, i) === null) return;
        for (const j of named) {
          const n = table.monsters[j];
          if (near(m.exp, n.exp) && near(m.hp, n.hp) && (n.hit === undefined || near(m.hit, n.hit))) { all.add(i); return; }
        }
      });
    }
    const nameOf = (s: ReadonlySet<number>, skip?: ReadonlySet<number>) => [...new Set([...s].filter((i) => !skip?.has(i)).map((i) => table.monsters[i].name))].sort();
    const first = nameOf(named);
    const label = first.find((n) => holds(n, typed) && words(n).length === typed.length) ?? typed.join(" ");
    return { kind: "monster", label: label[0].toUpperCase() + label.slice(1), monsters: all, named: first, similar: nameOf(all, named) };
  }
  const loose = table.areas.filter((a) => holds(a, typed));
  return loose.length ? { kind: "area", label: loose.join(", "), areas: new Set(loose) } : null;
}

/**
 * Up to `want` rooms near `from`, nearest first, that `ok` accepts: a walk outward over exits this character can take, at
 * most `GROW_DEPTH` moves from the nearest of `from`.
 */
export function grow(graph: RoomGraph, from: readonly string[], who: Traveller, ok: (key: string) => boolean, want: number, avoid?: ReadonlySet<string>): string[] {
  const seen = new Set(from);
  const out: string[] = [];
  let ring = [...from];
  for (let depth = 0; depth < GROW_DEPTH && ring.length && out.length < want; depth++) {
    const next: string[] = [];
    for (const k of ring) for (const to of onward(graph, k, who, avoid)) {
      if (seen.has(to)) continue;
      seen.add(to);
      next.push(to);
    }
    for (const k of next.sort()) if (out.length < want && ok(k)) out.push(k);
    ring = next;
  }
  return out;
}

const median = (xs: readonly number[]) => {
  const s = [...xs].sort((a, b) => a - b);
  return s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2;
};

/**
 * A monster's level by the table's calibration. CharmLvl 99 and up ("never") reads its level from experience and hit points
 * instead (`statLevel`, `SYS-platform-beta/load-prey-level-proxy-stats`); a no-experience one has none. CharmLvl 0 has none:
 * every level can charm it, so it says nothing of how hard the monster is (`SYS-platform-beta/nav-starter-loops`: the 53
 * CharmLvl-0 templates run from 5-experience shopkeepers and healers to a 65,000-experience storm giant king).
 */
/** Whether the monster's level is its CharmLvl (1-98), not one read from its stats. */
function charmLevelled(table: SpawnTable, i: number): boolean {
  const c = table.monsters[i].charm;
  return c > 0 && c < CHARM_NEVER;
}

export function monsterLevel(table: SpawnTable, i: number): number | null {
  const m = table.monsters[i];
  if (m.charm <= 0) return null;
  if (m.charm < CHARM_NEVER) return m.charm + table.calibration.offset;
  const lv = statLevel(m.exp ?? 0, m.hp ?? 0);
  return lv === null ? null : lv + table.calibration.offset;
}

interface RoomFit {
  fits: boolean;
  /** "rat L5, bat L9": what spawns, for the explanation. */
  spawns: string;
  why: string;
}

/** Whether a room's spawns fit the band, and why (or why not). Null when nothing spawns there. */
export function roomFit(table: SpawnTable, key: string, min: number, max: number): RoomFit | null {
  const set = table.sets[table.rooms[key] ?? -1];
  if (!set) return null;
  // A room in a level-gated pocket is for the levels the gate lets in, whatever its monsters read (the Newhaven Arena's
  // Small Cavern cave bear: levels 1-3).
  const gate = table.gates?.[key];
  const held = (l: number) => (gate ? Math.min(Math.max(l, gate.min), gate.max ?? Infinity) : l);
  const known = set.m.map((i) => monsterLevel(table, i)).filter((l): l is number => l !== null).map(held);
  // Each name once (a room's set can list a template twice, or two templates of one name and level); a level the gate
  // holds says what it counts as (nav-why-wording: the arena's cave bear L6 beside "median L3").
  const spawns = [...new Set(set.m.map((i) => {
    const l = monsterLevel(table, i);
    if (l === null) return table.monsters[i].name;
    return `${table.monsters[i].name} L${l}${held(l) === l ? "" : `, counted as L${held(l)}`}`;
  }))].join(", ");
  if (known.length === 0) return { fits: false, spawns, why: "its monsters have no level to judge" };
  // The boss rule reads CharmLvl alone, as it did before `statLevel` (s468's bosses were all CharmLvl 0 or 99+): a room's
  // usual experience is its CharmLvl-levelled monsters' median, and a boss is one with no CharmLvl level worth over BOSS_EXP x that.
  const charmed = set.m.filter((i) => charmLevelled(table, i));
  const usual = median((charmed.length ? charmed : set.m.filter((i) => monsterLevel(table, i) !== null)).map((i) => table.monsters[i].exp ?? 0));
  const boss = set.m.find((i) => !charmLevelled(table, i) && (table.monsters[i].exp ?? 0) > BOSS_EXP * usual);
  if (boss !== undefined) {
    const m = table.monsters[boss];
    return { fits: false, spawns, why: `a boss: ${m.name}, worth ${m.exp} experience, over ${BOSS_EXP}x the others` };
  }
  const mid = median(known);
  const top = Math.max(...known);
  if (mid < min) return { fits: false, spawns, why: `too easy (median L${mid})` };
  if (mid > max) return { fits: false, spawns, why: `too hard (median L${mid})` };
  if (top > max + OVER_BAND) return { fits: false, spawns, why: `a monster at L${top}, over ${max + OVER_BAND}` };
  const gated = gate ? `, held to the ${gate.max === undefined ? `level ${gate.min}+` : `levels ${gate.min}–${gate.max}`} entry gate` : "";
  return { fits: true, spawns, why: `median L${mid}${gated}` };
}

/** The exits from `key` this character can take, as the rooms they land in. */
function onward(graph: RoomGraph, key: string, who: Traveller, avoid?: ReadonlySet<string>): string[] {
  return (graph.rooms.get(key)?.exits ?? [])
    .filter((e) => "move" in judgeExit(e, who))
    .map(exitLands)
    .filter((to) => to !== key && graph.rooms.has(to) && !avoid?.has(to));
}

/**
 * The rooms with a monster whose hardest blow (`SpawnTable` monsters' `hit`) is over `maxHit` and that attacks on sight
 * (not `calm`: the town guardsmen, hit 120, line the Silvermere streets every road off the Newhaven skiff takes). A bot
 * neither hunts in them nor walks through them, to a lap, round one, or back to town (`GenerateRequest.maxHit`; owner s517,
 * `SYS-platform-beta/bots-walk-room-danger`). A lap only reachable through one is not offered.
 */
export function hardRooms(table: SpawnTable, maxHit: number): Set<string> {
  const out = new Set<string>();
  // A room that only lists one counts too: it may have walked in (`listedRooms`).
  for (const [key, si] of listedRooms(table)) {
    if (table.sets[si].m.some((i) => !table.monsters[i].calm && (table.monsters[i].hit ?? 0) > maxHit)) out.add(key);
  }
  return out;
}

/**
 * Fitting rooms in groups: two are together when this character can walk from each to the other directly or through one
 * room between (a corridor that spawns nothing); a one-way drop or a gate it can't pass back through splits them. Biggest
 * group first.
 */
export function clusters(graph: RoomGraph, fitting: ReadonlySet<string>, who: Traveller, avoid?: ReadonlySet<string>): string[][] {
  const parent = new Map([...fitting].map((k) => [k, k]));
  const find = (k: string): string => {
    let r = k;
    while (parent.get(r) !== r) r = parent.get(r)!;
    parent.set(k, r);
    return r;
  };
  const join = (a: string, b: string) => parent.set(find(a), find(b));
  const near = new Map<string, Set<string>>();
  for (const a of fitting) {
    const out = new Set<string>();
    for (const x of onward(graph, a, who, avoid)) {
      if (fitting.has(x)) out.add(x);
      else for (const y of onward(graph, x, who, avoid)) if (fitting.has(y)) out.add(y);
    }
    near.set(a, out);
  }
  for (const [a, out] of near) for (const b of out) if (near.get(b)!.has(a)) join(a, b);
  const by = new Map<string, string[]>();
  for (const k of fitting) by.set(find(k), [...(by.get(find(k)) ?? []), k]);
  return [...by.values()].sort((a, b) => b.length - a.length || a[0].localeCompare(b[0]));
}

/**
 * A closed lap from `anchor` through as many of `rooms` as the budget allows: always on to the nearest one not yet
 * passed that still leaves budget to get back (one that doesn't is passed over, not the end of the lap). Null when it
 * can't take in a second room. With no budget and nothing to avoid (a Complete loop) the lap is re-ordered (`betterTour`).
 */
export function tour(graph: RoomGraph, anchor: string, rooms: readonly string[], who: Traveller, budget: number, avoid?: ReadonlySet<string>): { steps: RouteStep[]; cost: number } | null {
  const round = avoid ? { avoid } : {};
  const left = new Set(rooms.filter((r) => r !== anchor));
  const steps: RouteStep[] = [];
  let cost = 0;
  let at = anchor;
  // The way home is only asked "within budget?": its cost, from one backward search (SYS-platform-beta/nav-data-build-time).
  const backCost = costHome(graph, anchor, who, avoid);
  while (left.size > 0) {
    const leg = planRoute(graph, at, left, who, { ...round, maxCost: budget - cost });
    if (!isRoute(leg)) break;
    const back = backCost(leg.to);
    if (back === Infinity || back > budget - cost - leg.cost) {
      // No way home in budget from the nearest room (a one-way drop: Smooth Crystal Tunnel's 7:1054, 55 steps back): the
      // budget only shrinks, so it is out for good. Try the next nearest (`SYS-platform-beta/nav-starter-lap-short-tour`).
      left.delete(leg.to);
      continue;
    }
    steps.push(...leg.steps);
    cost += leg.cost;
    for (const s of leg.steps) left.delete(s.to);
    at = leg.to;
  }
  const home = at === anchor ? null : planRoute(graph, at, anchor, who, round);
  const lap = home && isRoute(home) ? { steps: [...steps, ...home.steps], cost: cost + home.cost } : null;
  // A Complete loop (no step cap, nothing to avoid) takes the better order when it is no worse (owner s725, tourOrder.ts).
  return budget === Infinity && !avoid ? betterTour(graph, anchor, rooms, who, lap) : lap;
}

const DIR_WORD: Record<string, string> = { n: "north", s: "south", e: "east", w: "west", ne: "northeast", nw: "northwest", se: "southeast", sw: "southwest", u: "up", d: "down" };

/** A lap step's gate in words, or null for a plain walk. */
function gateWords(exit: RoomExit | undefined, step: RouteStep): string | null {
  const g = exit?.gate;
  if (!g) return step.kind === "walk" ? null : step.kind;
  switch (g.k) {
    case "door": return g.bolted ? "a door that may be bolted: opens or bashes it" : "a door: opens or bashes it";
    case "locked": return "a locked door: picks the lock";
    case "hidden": return g.search ? "a hidden exit: searches for it" : g.open ? `a secret exit: types ${g.open.map((o) => `"${o.phrase}"`).join(", then ")} to open it` : "a secret exit";
    case "trap": return "a trapped exit: it springs as you pass";
    case "spell": return "a spell exit: casts on whoever goes through";
    case "key": return `needs ${g.item}: you carry it`;
    case "toll": return `a toll of ${g.gold} gold: you can pay it`;
    case "text": return `types "${g.phrase}"`;
    case "command": {
      // SYS-platform-beta/nav-loop-why-command-gate-words: a special command's level need (go vortex, level 20+) is told too.
      const lv = g.needs.find((n): n is Extract<CommandNeed, { k: "level" }> => n.k === "level" && (n.min > 0 || n.max > 0));
      const at = !lv ? "" : lv.max > 0 ? (lv.min > 1 ? `; opens at levels ${lv.min}–${lv.max}` : `; opens up to level ${lv.max}`) : `; opens at level ${lv.min}`;
      return `types "${g.phrase}": a room command that moves you${at}`;
    }
    case "class": case "race": return `${g.allow ? `${g.allow}s only` : `no ${g.deny}s`}: you pass`;
    case "level": return `${g.max ? `levels ${g.min || 1}–${g.max}` : `level ${g.min}+`}: you pass`;
    case "alignment": return "an alignment gate: you pass";
    case "never": return g.why;
    case "timed": return `an exit that opens and shuts every ${Math.round(g.every / 60)} minutes`;
  }
}

export function lapGatesWhy(graph: RoomGraph, steps: readonly RouteStep[]): LoopWhy["gates"] {
  const out: LoopWhy["gates"] = [];
  for (const s of steps) {
    const room = graph.rooms.get(s.from);
    const exits = room ? movesOf(room).filter((e) => exitLands(e) === s.to) : [];
    const exit = exits.find((e) => (e.gate?.k === "text" || e.gate?.k === "command" ? e.gate.phrase === s.command : e.direction.toLowerCase() === DIR_WORD[s.command])) ?? exits[0];
    const what = gateWords(exit, s);
    if (what) out.push({ from: graph.rooms.get(s.from)?.name ?? s.from, command: s.command, what });
  }
  return out;
}

const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? "" : "s"}`;
/** "a, b and c" (SYS-platform-beta/copy-loop-summary-semicolons). */
export const andList = (xs: readonly string[]): string => (xs.length < 2 ? xs.join("") : `${xs.slice(0, -1).join(", ")} and ${xs[xs.length - 1]}`);
/**
 * The nearest bank, temple and trainer as sentences (a bank 1 step away, a temple 5 steps away, and a no-trainer note, when none is in reach) (SYS-platform-beta/copy-loop-summary-semicolons; style guide §3.1 rule 2).
 */
export function servicesWords(services: readonly { kind: string; steps: number | null }[]): string {
  const near = services.filter((s) => s.steps !== null).map((s) => `${plural(s.steps!, "step")} to a ${s.kind}`);
  const far = services.filter((s) => s.steps === null).map((s) => s.kind);
  const or = far.length < 2 ? far.join("") : `${far.slice(0, -1).join(", ")} or ${far[far.length - 1]}`;
  return [near.length ? `It is ${andList(near)}.` : "", far.length ? `There is no ${or} in reach.` : ""].filter(Boolean).join(" ");
}
/** A starved lap's note (nav-loop-starved-owner-pick): "These rooms spawn under 1 monster a minute at most." */
export function fewMonstersWords(per: number): string {
  const n = per < 1 ? "under 1" : String(Math.floor(per * 10) / 10);
  return `These rooms spawn ${n} monster${n === "1" || per < 1 ? "" : "s"} a minute at most.`;
}

/**
 * Up to `limit` loops for the request, best first; or why there are none. The best: the most fitting rooms on the lap
 * for the least walk to the nearest bank, temple and trainer.
 */
export function generateLoops(req: GenerateRequest, ctx: GenerateContext, limit = 3): Generated[] | { why: string } {
  const { graph, table, who } = ctx;
  if (!graph.rooms.has(ctx.here)) return { why: "Look around first" };
  if (!(req.min > 0) || req.max < req.min) return { why: "Give a level band: the lowest level first." };
  const area = req.area?.trim() ?? "";
  const typed = req.seed?.trim() ?? "";
  const seed = typed ? resolveSeed(table, typed, req.similar) : null;
  if (typed && !seed) return { why: `No monster or area is called "${typed}".` };
  // A bot's hit cap: its routes go round the rooms over it, so a lap it can only reach through one is out of reach.
  const hard = req.maxHit !== undefined || ctx.avoid?.size ? new Set([...(req.maxHit !== undefined ? hardRooms(table, req.maxHit) : []), ...(ctx.avoid ?? [])]) : undefined;
  const reach = ctx.reach ?? distancesFrom(graph, ctx.here, who, hard ? { avoid: hard } : {});
  const fit = new Map<string, RoomFit>();
  const within = req.within ? new Set(req.within) : null;
  let inBand = 0;
  for (const key of Object.keys(table.rooms)) {
    if (!graph.rooms.has(key)) continue;
    const set = table.sets[table.rooms[key]];
    if (area && table.areas[set.a] !== area && !req.with?.includes(key)) continue;
    if (within && !within.has(key)) continue;
    if (req.top !== undefined && set.m.some((i) => (monsterLevel(table, i) ?? 0) > req.top!)) continue;
    if (hard?.has(key)) continue;
    if (seed?.kind === "area" && !seed.areas.has(table.areas[set.a])) continue;
    let f = roomFit(table, key, req.min, req.max);
    if (seed?.kind === "monster") {
      // A room of the named monster is on the lap whatever the band says; the band only judges the rooms it grows into.
      if (!f || !set.m.some((i) => seed.monsters.has(i))) continue;
      f = { fits: true, spawns: f.spawns, why: f.fits ? f.why : `${seed.label.toLowerCase()} here; ${f.why}` };
    }
    if (!f?.fits) continue;
    inBand++;
    if (reach.has(key)) fit.set(key, f);
  }
  const where = seed ? (seed.kind === "area" ? ` in ${seed.label}` : ` with ${seed.label.toLowerCase()}`) : area ? ` in ${area}` : "";
  if (inBand === 0) return { why: seed?.kind === "monster" ? `${seed.label} spawns in no room.` : `No room${where} spawns monsters for levels ${req.min}–${req.max}.` };
  if (fit.size === 0) return { why: `${inBand === 1 ? "1 room" : `${inBand} rooms`}${where} fit${inBand === 1 ? "s" : ""}${seed?.kind === "monster" ? "" : ` levels ${req.min}–${req.max}`}, but you can't reach any from here.` };

  // A seeded lap may start from a single room and grow; an unseeded one needs two rooms that fit.
  const together = clusters(graph, new Set(fit.keys()), who, hard);
  const groups = together.filter((g) => g.length >= (seed ? 1 : 2));
  if (groups.length === 0) return { why: `The rooms${where} that fit levels ${req.min}–${req.max} are single rooms, too far apart to loop.` };
  const levelNote = seed?.kind === "monster" ? seedLevelNote(table, seed, req) : "";

  const scored: (Generated & { score: number })[] = [];
  const ranges = alignmentRanges(graph);
  for (const group of groups.slice(0, CLUSTERS_TRIED)) {
    // The lap starts at the cluster's room nearest the player.
    const anchor = [...group].sort((a, b) => reach.get(a)! - reach.get(b)! || a.localeCompare(b))[0];
    // Too few seed rooms: grow into the nearest neighbours that fit the band (owner s455).
    const added = new Map<string, RoomFit>();
    if (seed && group.length < GROW_MIN) {
      const ok = (k: string) => !fit.has(k) && reach.has(k) && !!roomFit(table, k, req.min, req.max)?.fits;
      for (const k of grow(graph, group, who, ok, GROW_MIN - group.length, hard)) added.set(k, roomFit(table, k, req.min, req.max)!);
    }
    const lap = tour(graph, anchor, [...group, ...added.keys()], who, req.budget, hard);
    if (!lap) continue;
    const fromAs = (as: Traveller) => distancesFrom(graph, anchor, as, { maxCost: SERVICE_REACH, ...(hard ? { avoid: hard } : {}) });
    const nearest = (from: ReadonlyMap<string, number>, rooms: readonly string[]) => {
      let best: { room: string; cost: number } | undefined;
      for (const r of rooms) {
        const cost = from.get(r);
        if (cost !== undefined && (!best || cost < best.cost)) best = { room: r, cost };
      }
      return best;
    };
    // The saved loop outlives the character's alignment of today, so the ways through a gate are kept apart from the rest.
    const open = fromAs({ ...who, evil: undefined, evilBands: undefined });
    const through = ranges.map((evil) => ({ evil, from: fromAs({ ...who, evil: undefined, evilBands: [evil] }) }));
    const services = (["bank", "temple", "trainer"] as const).map((kind) => {
      const rooms = kind === "bank" ? ctx.banks : kind === "temple" ? ctx.temples : ctx.trainers;
      return loopService(kind, nearest(open, rooms), through.map(({ evil, from }) => ({ evil, near: nearest(from, rooms) })),
        (room) => ctx.serviceName?.(room) ?? graph.rooms.get(room)?.name ?? room);
    });

    const lapRooms = [anchor, ...lap.steps.map((s) => s.to).slice(0, -1)];
    const seen = new Set<string>();
    const rooms: LoopWhy["rooms"] = [];
    let worth = 0;
    let tooHard = 0;
    const tally = new Map<number, number>();
    const areaTally = new Map<string, number>();
    for (const key of lapRooms) {
      if (seen.has(key)) continue;
      seen.add(key);
      const f = fit.get(key) ?? added.get(key) ?? roomFit(table, key, req.min, req.max);
      const name = graph.rooms.get(key)?.name ?? key;
      const fits = fit.has(key) || added.has(key);
      const tag = added.has(key) ? "added to make a loop" : fits ? "fits" : "on the way";
      rooms.push({ key, name, fits, why: f ? `${tag}: ${f.spawns} (${f.why})` : "on the way: nothing spawns" });
      if (!fits) continue;
      // A monster seed's room counts by how it sits in the band: in it in full, too easy a little, too hard against.
      if (seed?.kind === "monster" && !added.has(key)) {
        const b = roomFit(table, key, req.min, req.max);
        const hard = !b?.fits && !(b && /^too easy/.test(b.why));
        if (hard) tooHard++;
        worth += b?.fits ? ROOM_WORTH : hard ? -ROOM_WORTH : ROOM_WORTH / 3;
      } else worth += ROOM_WORTH;
      const set = table.sets[table.rooms[key]];
      for (const m of set.m) tally.set(m, (tally.get(m) ?? 0) + 1);
      if (set.a >= 0) areaTally.set(table.areas[set.a], (areaTally.get(table.areas[set.a]) ?? 0) + 1);
    }
    // One entry per monster name (two templates can share one), at the higher level.
    const byName = new Map<string, { name: string; level: number | null; rooms: number }>();
    for (const [i, n] of tally) {
      const name = table.monsters[i].name;
      const level = monsterLevel(table, i);
      const had = byName.get(name);
      byName.set(name, had
        ? { name, level: had.level === null ? level : level === null ? had.level : Math.max(had.level, level), rooms: Math.max(had.rooms, n) }
        : { name, level, rooms: n });
    }
    const monsters = [...byName.values()].sort((a, b) => b.rooms - a.rooms || a.name.localeCompare(b.name));
    const fitting = rooms.filter((r) => r.fits).length;
    const darkRoomKeys = ctx.dark ? rooms.filter((r) => r.fits && ctx.dark!.has(r.key)).map((r) => r.key) : [];
    const dark = darkRoomKeys.length;
    const darkest = darkestOf(darkRoomKeys, ctx.darkLight);
    const lapArea = area || [...areaTally].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0]?.[0] || "";
    const serviceCost = servicesFor(services, who).reduce((t, s) => t + (s.steps ?? MISSING_SERVICE), 0);
    const near = servicesWords(servicesFor(services, {}));
    const grownOnLap = [...added.keys()].filter((k) => seen.has(k));
    const into = [...new Set(grownOnLap.map((k) => table.areas[table.sets[table.rooms[k]]?.a] ?? graph.rooms.get(k)?.name ?? k))].sort();
    const crossed = area && req.with?.length ? [...new Set(rooms.filter((r) => r.fits).map((r) => table.areas[table.sets[table.rooms[r.key]]?.a]).filter((a) => a !== undefined && a !== area))].sort() : [];
    const makes = rooms.filter((r) => r.fits).map((r) => r.key);
    const supply = lapSupplyTotal(table, graph, lap.steps, makes);
    const exp = lapEarns(table, graph, lap.steps, makes, req.min, lapFoes(table, { evilBands: bandsOf(ctx.who) }));
    const fightsFrom = lapFightsFrom(table, graph, lap.steps, req.min);
    const frailFrom = lapFrailFrom(table, graph, lap.steps, req.min);
    const extended = into.length ? ` It extends into ${andList(into)} because there are too few rooms${where}.` : crossed.length ? ` It crosses into ${andList(crossed)} because there are too few rooms${where}.` : "";
    scored.push({
      score: worth - serviceCost,
      steps: lap.steps,
      area: lapArea,
      ...(seed?.kind === "monster" ? { label: seed.label } : {}),
      level: { min: req.min, max: req.max },
      monsters: monsters.map((m) => m.name),
      why: {
        request: { ...req, ...(area ? { area } : {}), ...(typed ? { seed: typed } : {}) },
        calibration: table.calibration,
        summary: `${plural(fitting, "room")} ${seed?.kind === "monster" ? `for ${seed.label.toLowerCase()}` : "that fit"}, out of a group of ${group.length}${lapArea ? ` in ${lapArea}` : ""}, make a lap of ${plural(lap.steps.length, "step")}. ${near}${extended}${levelNote}${tooHard * 2 > fitting ? ` Most of these rooms are harder than levels ${req.min}–${req.max}.` : ""}`,
        clusters: Math.min(groups.length, CLUSTERS_TRIED),
        rooms,
        monsters,
        gates: lapGatesWhy(graph, lap.steps),
        services,
        ...(dark > 0 ? { dark } : {}),
        ...(dark > 0 && darkest !== undefined ? { darkest } : {}),
        ...(supply !== undefined ? { supply } : {}),
        ...(exp !== undefined ? { exp } : {}),
        ...(fightsFrom !== undefined ? { fightsFrom } : {}),
        ...(frailFrom !== undefined ? { frailFrom } : {}),
      },
    });
  }
  if (scored.length === 0) return { why: `No group of rooms that fit levels ${req.min}–${req.max}${where} makes a lap within ${req.budget} steps.` };
  // One worth nothing to this character after every other (`SYS-platform-beta/loop-worth-counts-calm`).
  return scored.sort((a, b) => Number(a.why.exp === 0) - Number(b.why.exp === 0) || b.score - a.score).slice(0, limit).map(({ score: _s, ...g }) => g);
}

/**
 * The game's generation pass (engine `world/respawn.ts`): every 5 s (the monster-generation-rate server
 * setting), it rolls only for the rooms characters stand in and the rooms one exit away.
 */
const GEN_PASSES_A_MINUTE = 60 / 5;
/** Pass 1, the room a character stands in: a normal room makes a monster on a roll under 5 of 1-99 (respawn.ts). */
const STOOD_IN_ODDS = 4 / 99;
/** Pass 2, each exit of that room: a roll under 6 of 1-99 fills the room beyond; the first normal room hit ends the walk. */
const EXIT_ODDS = 5 / 99;
// cap: measured s508 soak (scripts/soak/README.md): a character walks an empty lap at about a step a second
const LAP_STEP_SECONDS = 1;

// cap: measured s894 (`_lapSupply.probe.ts`, Dying Fields): the fastest walker still spends a second (one game tick) on each monster it meets
const LAP_MEET_SECONDS = 1;
// cap: measured s875 (12 fights each at levels 3-32, Warrior, Ninja, Paladin and Cleric in their level's kit): hit points a second taken off a monster of the character's level, for each level (4.2 at 12; a fight of 11-26 s at every level)
const FIGHT_HP_A_LEVEL = 0.35;
// cap: measured s875 (three classes, 20 game minutes on the cave worm's lap with and without their HP held full): half a second of rest or healing for each second of fighting
const REST_A_FIGHT_SECOND = 0.5;
// cap: safety: the lap time settles in a few passes (each lair's share only steps up, the shared rates add under a quarter)
const LAP_SETTLE_PASSES = 32;

/**
 * `LoopWhy.supply` (`SYS-platform-beta/nav-loop-supply-check`): the most monsters a minute each of the lap's `fitting`
 * rooms can give ONE character who walks the lap without a pause, by room. From the engine's rules, not the rooms' sum:
 * - A **lair** fills to its `maxRegen` when the character walks in, once its delay since the last kill is past
 *   (`world/generate.ts` `onUserAllowedInRoom`): one fill at the first visit after the delay.
 * - A **normal** room makes a monster only on the pass's rolls for the room the character stands in and the rooms one exit
 *   away. So all the lap's normal rooms share one rate: the share of the lap spent in them times the stood-in roll, plus
 *   the chance one exit into them hits. A long lap of normal rooms makes no more than a short one. A room's turn is its
 *   own delay and then the calls until one makes a monster: a call for a room still in its delay is lost.
 * - An **arena** room rolls only while the character stands in it: its rate times its share of the lap.
 * - **A monster held to one** (`SpawnTable.monsters[].regen`, `SYS-platform-beta/nav-lap-supply-part-lair-over`): the game
 *   picks the monster before it checks the limit (`world/generate.ts` `MonsterGenerator.generate`, the population limit and
 *   `world/respawn.ts` `uniqueRespawnRefused`), so a pick of one that lives or was killed in the last hours makes nothing,
 *   and a lair's fill ends there (`onUserAllowedInRoom` breaks at the first refusal). Its share of the picks is lost.
 * - **A monster limited to more than one, or to one with no wait, is counted in full**
 *   (`SYS-platform-beta/nav-lap-supply-limit-above-one`, measured s896): the walker kills what it meets, so the limit is
 *   reached only by monsters the pass made in rooms it has not come to yet or that wandered off. On 84 of the 86 loops with
 *   such a monster lifting the limits changes the walk by nothing or by less than its seeds differ.
 * - **A monster that brings others** (`SpawnTable.monsters[].more`, `SYS-platform-beta/nav-lap-supply-normal-under`): the
 *   spell a new monster casts can summon more, in the same room and past the room's limits, so one spawn call makes the
 *   whole gang. Each call counts as its gang; a lair's fill ends once the room holds its `maxRegen`, gang members included.
 * - **The lap's time** is a second a step and a second for each monster met
 *   (`SYS-platform-beta/nav-lap-supply-lair-heavy-over`): a lap of lairs that fill at every visit is slowed by its own
 *   monsters, so its rate can never pass one a second. Solved by repeating until the lap time settles.
 * - **A room's own monster** (`SpawnTable.own`, the cave worm of 1:866; `SYS-platform-beta/nav-drop-small-starved-loops`) is
 *   made again as the character steps in, with no wait (`onUserAllowedInRoom`, `user_allowed_in_room`): one a
 *   visit, beside what the room draws.
 * Undefined with a catalogue that has no `supply`. The s842 walk measured 0.85-45 a minute where the sum said 4-170.
 */
export function lapSupply(table: SpawnTable, graph: RoomGraph, steps: readonly { from: string }[], fitting: readonly string[]): Map<string, number> | undefined {
  return lapSupplyParts(table, graph, steps, fitting)?.by;
}
/**
 * `lapSupply` (`by`), and the part of each room's rate that is its own monster (`own`, `SpawnTable.own`), for `lapExp`; `crowding` and `aFight` by room, for `lapFightsFrom`.
 * With `level`, what a character of that level can kill rather than what the rooms can make: each monster met takes the
 * time to kill it and to rest after it (`killSeconds`), so the lap is longer, and the kills never fill more than the minute;
 * a group past the crowd limit a run starts with (`DEFAULT_CROWD_CAP`) is walked past and gives nothing. `foes`: a monster the
 * run does not fight takes no time (absent: it fights every one).
 */
export function lapSupplyParts(table: SpawnTable, graph: RoomGraph, steps: readonly { from: string }[], fitting: readonly string[], level?: number, foes: LapFoes = () => true): { by: Map<string, number>; own: Map<string, number>; crowding: (key: string) => number; aFight: (key: string) => number } | undefined {
  if (!table.supply) return undefined;
  const own = (key: string): number => table.supply![key] ?? 0;
  // The share of the room's spawn calls that make a monster: a pick of a monster the game holds to one, with a wait of
  // hours after its death, is refused and nothing else is picked in its place.
  const made = (key: string): number => {
    const set = table.sets[table.rooms[key] ?? -1];
    if (!set?.w) return 1;
    const refused = set.m.reduce((t, mi, i) => t + (table.monsters[mi]?.regen ? set.w![i] ?? 0 : 0), 0);
    return Math.min(1, Math.max(0, 1 - refused));
  };
  // What one spawn call that makes a monster makes in all, as [share of those calls, monsters]: the monster picked and the
  // ones its creation brings (`SpawnTable.monsters[].more`).
  const sizes = (key: string): [number, number][] => {
    const set = table.sets[table.rooms[key] ?? -1];
    if (!set?.w) return [[1, 1]];
    const by = new Map<number, number>();
    set.m.forEach((mi, i) => {
      const x = table.monsters[mi];
      if (x && !x.regen) by.set(1 + (x.more ?? 0), (by.get(1 + (x.more ?? 0)) ?? 0) + (set.w![i] ?? 0));
    });
    const all = [...by.values()].reduce((a, b) => a + b, 0);
    return all > 0 ? [...by].map(([size, w]) => [w / all, size]) : [[1, 1]];
  };
  // A lair's fill: calls until the room holds `cap` or one is refused (`onUserAllowedInRoom`); each call adds its whole gang.
  // As [chance, monsters].
  const lairFills = (key: string, cap: number): [number, number][] => {
    const q = made(key), each = sizes(key);
    const at = new Map<number, number>([[0, 1]]), ends = new Map<number, number>();
    const add = (to: Map<number, number>, n: number, p: number) => to.set(n, (to.get(n) ?? 0) + p);
    for (let held = 0; held < cap; held++) {
      const p = at.get(held) ?? 0;
      if (p <= 0) continue;
      add(ends, held, p * (1 - q));
      for (const [share, size] of each) add(held + size < cap ? at : ends, held + size, p * q * share);
    }
    return [...ends].map(([n, p]) => [p, n]);
  };
  // Every [chance, monsters] the character finds together in the room. With `level`, only those a run fights: a bigger
  // group is walked past (`crowdSkip`), so it gives nothing.
  const groups = (key: string): [number, number][] => {
    const all = table.kind?.[key] === 3 ? lairFills(key, table.crowd?.[key] ?? 1) : sizes(key);
    return level === undefined ? all : all.filter(([, n]) => n <= DEFAULT_CROWD_CAP);
  };
  const met = (key: string): number => groups(key).reduce((t, [p, n]) => t + p * n, 0);
  // Monsters killed one after another all hit meanwhile: n of them deal (n + 1) / 2 times what n met one by one do.
  const crowding = (key: string): number => {
    const n = met(key);
    return n > 0 ? groups(key).reduce((t, [p, k]) => t + (p * k * (k + 1)) / 2, 0) / n : 1;
  };
  // Fights for each monster met: a group is one fight.
  const aFight = (key: string): number => {
    const n = met(key);
    return n > 0 ? groups(key).reduce((t, [p, k]) => t + (k > 0 ? p : 0), 0) / n : 1;
  };
  const lairs: string[] = [], arenas: string[] = [];
  const normal = new Set<string>();
  const visits = new Map<string, number>();
  for (const s of steps) visits.set(s.from, (visits.get(s.from) ?? 0) + 1);
  for (const key of new Set(fitting)) {
    if (own(key) <= 0) continue;
    const kind = table.kind?.[key] ?? 0;
    if (kind === 3) lairs.push(key);
    else if (kind === 2) arenas.push(key);
    else normal.add(key);
  }
  let stood = 0, beside = 0;
  for (const s of steps) {
    if (normal.has(s.from)) stood++;
    beside += new Set((graph.rooms.get(s.from)?.exits ?? []).map((e) => e.destKey).filter((k) => normal.has(k))).size;
  }
  const n = Math.max(1, steps.length);
  const passRate = GEN_PASSES_A_MINUTE * ((stood / n) * STOOD_IN_ODDS + (1 - Math.pow(1 - EXIT_ODDS, beside / n)));
  const walkSeconds = steps.length * LAP_STEP_SECONDS;
  const remade = [...new Set(fitting)].filter((k) => table.own?.[k] !== undefined && visits.has(k));
  const ownAt = (lapMinutes: number): Map<string, number> => new Map(lapMinutes > 0 ? remade.map((k) => [k, visits.get(k)! / lapMinutes]) : []);
  const at = (lapMinutes: number): Map<string, number> => {
    const out = new Map<string, number>();
    // The room refills at the first visit after its delay. The delay is counted in whole clock minutes and the kill's own
    // minute does not count (generate.ts step 5: refused while `now - delay <= killed`), so half a minute more on average.
    const refill = (delay: number): number => (lapMinutes > 0 ? lapMinutes * Math.ceil((delay + 0.5) / lapMinutes) : delay + 0.5);
    for (const key of lairs) {
      const cap = table.crowd?.[key] ?? 1;
      // The fill stops at the first call refused, so a lair of 3 whose calls make a monster half the time fills to 0.875.
      out.set(key, met(key) / refill(cap / own(key)));
    }
    for (const key of arenas) out.set(key, made(key) * met(key) * (steps.length ? (own(key) * (visits.get(key) ?? 0)) / steps.length : own(key)));
    if (normal.size) {
      const limit = (key: string): number => 1 / refill(1 / own(key));
      const limits = [...normal].reduce((t, k) => t + limit(k), 0);
      // A room's turn: its wait, then the pass's calls until one makes a monster. A call that lands on a room still waiting
      // is lost (generate.ts step 5 refuses it), so the two times add (`SYS-platform-beta/nav-lap-supply-gang-over`: on a
      // lap of 6 rooms 33 of 72 calls in an hour were lost this way); before, the room took the lesser of the two rates.
      for (const key of normal) {
        const calls = limits > 0 ? (passRate * made(key) * limit(key)) / limits : 0;
        out.set(key, calls > 0 ? met(key) / (1 / limit(key) + 1 / calls) : 0);
      }
    }
    for (const [key, rate] of ownAt(lapMinutes)) out.set(key, (out.get(key) ?? 0) + rate);
    return out;
  };
  const takes = new Map([...new Set(fitting)].map((k) => [k, roomKillSeconds(table, k, level, crowding(k), foes)]));
  // Seconds of each minute spent on the monsters met, at a lap of `lapMinutes`.
  const busy = (rates: ReadonlyMap<string, number>, lapMinutes: number): number => {
    const mine = ownAt(lapMinutes);
    return [...rates].reduce((t, [k, rate]) => t + (rate - (mine.get(k) ?? 0)) * (takes.get(k) ?? LAP_MEET_SECONDS) + (foes(table.own?.[k] ?? -1) ? (mine.get(k) ?? 0) * killSeconds(table, table.own?.[k] ?? -1, level) : 0), 0);
  };
  let seconds = walkSeconds;
  let out = at(seconds / 60);
  if (walkSeconds <= 0) return { by: out, own: new Map(), crowding, aFight };
  for (let pass = 0; pass < LAP_SETTLE_PASSES; pass++) {
    const next = walkSeconds + (busy(out, seconds / 60) * seconds) / 60;
    if (next - seconds < 0.01) break;
    seconds = next;
    out = at(seconds / 60);
  }
  const mine = ownAt(seconds / 60), over = level === undefined ? 1 : Math.max(1, busy(out, seconds / 60) / 60);
  const share = (rates: Map<string, number>) => (over > 1 ? new Map([...rates].map(([k, rate]) => [k, rate / over])) : rates);
  return { by: share(out), own: share(mine), crowding, aFight };
}
/** The seconds a monster takes a character of `level`, its rest after it included; with no level or no hit points known, the walker's second. */
function killSeconds(table: SpawnTable, monster: number, level?: number, crowding = 1): number {
  const hp = table.monsters[monster]?.hp;
  if (level === undefined || !hp) return LAP_MEET_SECONDS;
  return LAP_MEET_SECONDS + (hp / (FIGHT_HP_A_LEVEL * Math.max(1, level))) * (1 + REST_A_FIGHT_SECOND * crowding);
}
/** `killSeconds` over what the room draws, by each monster's share of the picks (never one the game holds to one with a wait). `crowding`: the rest, times this. One the run does not fight (`foes`) takes none. */
function roomKillSeconds(table: SpawnTable, key: string, level?: number, crowding = 1, foes: LapFoes = () => true): number {
  const set = table.sets[table.rooms[key] ?? -1];
  let total = 0, count = 0;
  set?.m.forEach((mi, i) => {
    if (set.w && (table.monsters[mi]?.regen || (level !== undefined && 1 + (table.monsters[mi]?.more ?? 0) > DEFAULT_CROWD_CAP))) return;
    const w = set.w ? set.w[i] ?? 0 : 1;
    if (foes(mi)) total += w * killSeconds(table, mi, level, crowding);
    count += w;
  });
  return count > 0 ? total / count : LAP_MEET_SECONDS;
}
/** A `lapSupply` result summed and rounded for the card (`LoopWhy.supply`). */
export function supplyTotal(by: ReadonlyMap<string, number> | undefined): number | undefined {
  return by ? Math.round([...by.values()].reduce((a, b) => a + b, 0) * 100) / 100 : undefined;
}
/** `lapSupply` summed and rounded for the card (`LoopWhy.supply`). */
export function lapSupplyTotal(table: SpawnTable, graph: RoomGraph, steps: readonly { from: string }[], fitting: readonly string[]): number | undefined {
  return supplyTotal(lapSupply(table, graph, steps, fitting));
}

/**
 * `LoopWhy.exp`: the experience a minute a lap gives one walker: each room's share of the monsters killed
 * (`lapSupplyParts` at the loop's level, monsters a minute; never the room's own rate, `SYS-platform-beta/nav-lap-exp-room-sums`) times the mean
 * experience of a monster the room makes. The mean is over what `lapSupply` counts
 * (`SYS-platform-beta/nav-lap-supply-gang-over`): each monster by its share of the picks, never one the game holds to one
 * with hours to wait, and with the monsters its creation brings (`moreExp` over `more`). A set with no shares (an older
 * catalogue) takes the plain mean. `own`: the part of `supply` that is the rooms' own monsters (`lapSupplyParts`), at that
 * monster's experience. `most`: leave out a monster that comes with more than this together. `foes`: a monster the run does not fight earns
 * nothing, and the ones it brought go with it. Undefined when no room has both.
 */
export function lapExp(table: SpawnTable, supply: ReadonlyMap<string, number>, own: ReadonlyMap<string, number> = new Map(), most = Infinity, foes: LapFoes = () => true): number | undefined {
  let total = 0;
  let any = false;
  for (const [key, rate] of own) {
    const mi = table.own?.[key] ?? -1, exp = table.monsters[mi]?.exp;
    if (exp === undefined) continue;
    if (foes(mi)) total += rate * exp;
    any = true;
  }
  for (const [key, all] of supply) {
    const rate = all - (own.get(key) ?? 0);
    const set = table.sets[table.rooms[key]];
    if (!rate || !set) continue;
    let exp = 0, count = 0;
    set.m.forEach((mi, i) => {
      const x = table.monsters[mi];
      if (x.exp === undefined || (set.w && (x.regen || 1 + (x.more ?? 0) > most))) return;
      const w = set.w ? set.w[i] ?? 0 : 1;
      if (foes(mi)) exp += w * (x.exp + (set.w ? x.moreExp ?? 0 : 0));
      count += w * (1 + (set.w ? x.more ?? 0 : 0));
    });
    if (count <= 0) continue;
    total += rate * (exp / count);
    any = true;
  }
  return any ? Math.round(total) : undefined;
}

/** `LoopWhy.exp` for a lap: `lapExp` over what a character of `level`, the loop's, can kill on it in a minute (`SYS-platform-beta/nav-cave-worm-loop`). `foes`: the monsters a run fights (`lapFoes`; absent, those of a character of whom nothing is known). */
export function lapEarns(table: SpawnTable, graph: RoomGraph, steps: readonly { from: string }[], fitting: readonly string[], level: number, foes: LapFoes = lapFoes(table)): number | undefined {
  const killed = lapSupplyParts(table, graph, steps, fitting, level, foes);
  if (!killed) return undefined;
  const exp = lapExp(table, killed.by, killed.own, DEFAULT_CROWD_CAP, foes);
  // Every group on the lap is one a run walks past or leaves alone: it earns nothing, which is known, unlike experience the catalogue lacks.
  return exp ?? (fitting.some((k) => table.sets[table.rooms[k] ?? -1]?.m.some((mi) => table.monsters[mi]?.exp !== undefined)) ? 0 : undefined);
}

/**
 * A loop's worth for one character (`LapWalker`), its rooms and level read off the entry: a planned lap's own rooms, else the
 * built-in loop's. A built-in loop on which nothing differs from a character of whom nothing is known, for whom the catalogue
 * counted it, keeps that count (a lap costs about 1 ms, and Suggested asks for each in reach of the level). The entry's stored `why.exp` when the catalogue or the entry lacks what the count needs.
 */
export function loopWorth(entry: LoopEntry, table: SpawnTable, graph: RoomGraph, walker: LapWalker): number | undefined {
  const why = entry.why, level = entry.level?.min;
  const on = new Set(entry.steps.map((s) => s.from));
  const fitting = why?.rooms?.filter((r) => r.fits).map((r) => r.key) ?? why?.request?.within?.filter((k) => on.has(k));
  if (!fitting?.length || level === undefined) return why?.exp;
  const foes = lapFoes(table, walker), anyone = lapFoes(table);
  const same = (i: number | undefined) => i === undefined || foes(i) === anyone(i);
  if (entry.source === "starter" && fitting.every((k) => same(table.own?.[k]) && (table.sets[table.rooms[k] ?? -1]?.m ?? []).every(same))) return why?.exp;
  return lapEarns(table, graph, entry.steps, fitting, level, foes) ?? why?.exp;
}

// cap: measured s875 (Warrior, Ninja, Cleric, Priest and Mage in their level's kit, levels 1-50): the middle class's most HP is 38, 88, 180, 272 and 496 at levels 1, 8, 20, 30 and 50; armour 11-26 to level 8, 18-38 at 20, 19-46 past 30
const kitAt = (level: number) => ({ maxHp: 30 + 8 * level, ac: 14 + Math.floor(level / 2), dr: Math.floor(level / 12), magicRes: 60 });
/** The share of its HP a character can lose before a run leaves the fight: a new player's Leave the Fight mark, 25% (`DEFAULT_PROFILE.runBelow`). */
const CAN_LOSE = 0.75;
/** A combat round, in seconds. */
const ROUND_SECONDS = 5;
// cap: internal levels looked at; a lap past it is too hard for every one of them
const LEVELS_LOOKED = 100;
const fightCosts = new WeakMap<SpawnTable, Map<string, number>>();
/** The HP one monster takes from a level-kit character of `level` before it dies: its mean round (`meanRound`) over the time to kill it. */
function fightCost(table: SpawnTable, monster: number, level: number): number {
  let memo = fightCosts.get(table);
  if (!memo) fightCosts.set(table, (memo = new Map()));
  const key = `${monster}:${level}`, known = memo.get(key);
  if (known !== undefined) return known;
  const x = table.monsters[monster];
  const cost = x?.hp && x.deals ? ((meanRound(x.deals, kitAt(level)) ?? 0) * x.hp) / (FIGHT_HP_A_LEVEL * level) / ROUND_SECONDS : 0;
  memo.set(key, cost);
  return cost;
}
/**
 * `LoopWhy.fightsFrom`: the lowest level whose level-kit character loses no more HP in the lap's ordinary fight than it can and
 * still walk away (`CAN_LOSE`). The ordinary fight is the mean of those met on a lap walked at `level`, the loop's, in every
 * room of it, a group counted as one fight (never one past the crowd limit, which a run walks past). From the monsters' own
 * attacks, energy, damage and hit points, never their level, which is our figure (`SYS-platform-beta/nav-suggested-deadly-top`).
 */
export function lapFightsFrom(table: SpawnTable, graph: RoomGraph, steps: readonly { from: string }[], level: number): number | undefined {
  const met = lapFights(table, graph, steps, level);
  if (!met) return undefined;
  return firstLevel((at) => [...met.share].reduce((t, [mi, n]) => t + n * fightCost(table, mi, at), 0) / met.fights <= CAN_LOSE * kitAt(at).maxHp);
}

/** The first level `bears` holds at: a higher level kills faster and has more HP, so it holds at all those from the first. */
function firstLevel(bears: (level: number) => boolean): number {
  let lo = 1, hi = LEVELS_LOOKED + 1;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (bears(mid)) hi = mid; else lo = mid + 1;
  }
  return lo;
}

// cap: measured s878d (Mage, Priest, Druid on the first Suggested loops at levels 3-30, 270 runs each): over half its HP a fight a full caster mostly dies; three quarters, the others' mark, keeps most of the deadly laps
const FRAIL_CAN_LOSE = 0.5;
// cap: measured s878d (the same runs): a monster this much of the lap is met within minutes, and the hardest of them kills
const FRAIL_MEETS = 0.05;
/**
 * `LoopWhy.frailFrom`: the lowest level a full caster (Mage, Priest, Druid) can walk the lap at (`SYS-platform-beta/nav-suggested-deadly-top`):
 * neither its ordinary fight nor any one monster it meets often (`FRAIL_MEETS` of the lap's) takes more than `FRAIL_CAN_LOSE` of a
 * character's HP. A monster that never attacks first (`calm`: the town guards in the sewer) is left out;
 * a lap of nothing else (a town's park) has no such level, and is judged by `fightsFrom` as for every class.
 */
export function lapFrailFrom(table: SpawnTable, graph: RoomGraph, steps: readonly { from: string }[], level: number): number | undefined {
  const met = lapFights(table, graph, steps, level);
  if (!met) return undefined;
  const all = [...met.share.values()].reduce((t, n) => t + n, 0);
  const foes = [...met.share].filter(([mi]) => !table.monsters[mi]!.calm);
  if (!foes.length) return undefined;
  return firstLevel((at) => {
    const most = FRAIL_CAN_LOSE * kitAt(at).maxHp;
    return foes.reduce((t, [mi, n]) => t + n * fightCost(table, mi, at), 0) / met.fights <= most
      && foes.every(([mi, n]) => n / all < FRAIL_MEETS || fightCost(table, mi, at) <= most);
  });
}

/** The fights met on a lap walked at `level` (`lapFightsFrom`): how many a minute, and how many of each monster they hold in all. */
export function lapFights(table: SpawnTable, graph: RoomGraph, steps: readonly { from: string }[], level: number): { fights: number; share: Map<number, number> } | undefined {
  if (!table.monsters.some((x) => x.deals?.o)) return undefined;
  const rooms = [...new Set(steps.map((s) => s.from))].filter((k) => table.sets[table.rooms[k] ?? -1] || table.own?.[k] !== undefined);
  const met = lapSupplyParts(table, graph, steps, rooms, level);
  if (!met) return undefined;
  let fights = 0;
  // Monster -> how many times its cost one fight in all counts.
  const share = new Map<number, number>();
  const add = (mi: number, n: number) => share.set(mi, (share.get(mi) ?? 0) + n);
  for (const [key, all] of met.by) {
    const own = met.own.get(key) ?? 0, rate = all - own, set = table.sets[table.rooms[key] ?? -1];
    if (own > 0) { fights += own; add(table.own![key], own); }
    if (!(rate > 0) || !set) continue;
    const drawn = set.m.map((mi, i): [number, number] => {
      const x = table.monsters[mi];
      return [mi, set.w && (x.regen || 1 + (x.more ?? 0) > DEFAULT_CROWD_CAP) ? 0 : set.w ? set.w[i] ?? 0 : 1];
    });
    const sum = drawn.reduce((t, [, w]) => t + w, 0);
    if (sum <= 0) continue;
    fights += rate * met.aFight(key);
    for (const [mi, w] of drawn) if (w > 0) add(mi, (rate * met.crowding(key) * w) / sum);
  }
  return fights > 0 ? { fights, share } : undefined;
}

/** A monster seed's level against the band, when it falls outside: " Roc is about level 25, above levels 8–12." */
function seedLevelNote(table: SpawnTable, seed: Extract<Seed, { kind: "monster" }>, req: GenerateRequest): string {
  const levels = [...seed.monsters].filter((i) => seed.named.includes(table.monsters[i].name)).map((i) => monsterLevel(table, i)).filter((l): l is number => l !== null);
  const sim = seed.similar.length ? ` Also monsters like it: ${seed.similar.join(", ")}.` : "";
  if (levels.length === 0) return sim;
  const lo = Math.min(...levels), hi = Math.max(...levels);
  const said = lo === hi ? `about level ${lo}` : `about levels ${lo}–${hi}`;
  const off = hi < req.min ? `, below levels ${req.min}–${req.max}` : lo > req.max ? `, above levels ${req.min}–${req.max}` : "";
  return off ? ` ${seed.label} is ${said}${off}.${sim}` : sim;
}

/** A generated loop as an ordinary loop entry (`source: "generated"`), named for its area and band unless given a name. */
export function generatedEntry(g: Generated, id: string, name?: string): LoopEntry {
  const band = g.level.min === g.level.max ? `level ${g.level.min}` : `levels ${g.level.min}–${g.level.max}`;
  return {
    id,
    name: name?.trim() || `${g.label || g.area || "Generated"} loop, ${band}`,
    file: "",
    area: g.area,
    level: { ...g.level },
    monsters: g.monsters,
    steps: g.steps,
    source: "generated",
    why: g.why,
  };
}

/** A catalogue lap takes in at least this many fitting rooms: fewer is a walk to a room and back, not a loop (nav/families.ts). */
// cap: measured s807 sweep (mmud/docs/unsourced-rules.md "Measured s807"): 2 adds 40 walk-to-a-room-and-back laps, 4-5 drop 26-46 real loops
export const LAP_MIN_ROOMS = 3;
/**
 * `SYS-platform-beta/nav-loop-small-area-audit` (owner s536: a sewer loop (room 1/547) offered for levels 6-10, 3 rooms, 4 steps, starves):
 * a catalogue lap whose fitting rooms can make fewer than this many monsters a minute between them (`LoopWhy.supply`, a
 * ceiling from the rooms' data) starves. One every 20 s at most: the s536 audit's weak laps read 0.5-3.0, its sound ones 5+.
 */
export const STARVED_SUPPLY = 3;
/**
 * `SYS-platform-beta/nav-drop-small-starved-loops` (owner s874: too few rooms to be a loop worth walking):
 * a starved lap with this many fitting rooms or fewer is left out of the catalogue (`smallLoops.ts` `dropSmallStarved`).
 */
// cap: owner s874, "a handful"; 8 leaves out 71 of the 495 loops of the 1.11p data
export const SMALL_LAP_ROOMS = 8;
