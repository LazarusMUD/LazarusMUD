/**
 * Loop families (`SYS-platform-beta/nav-loop-families`; owner s571, s573, s574; spec `mmud/docs/systems/client-navigation.md`
 * "Loop families ... owner s571" and "Families build plan (s574)"). The catalogue's loops for the whole world: one per spawn
 * group (a `SpawnTable.sets` entry: the rooms that roll the same monsters), split by place and then by size, plus a Complete
 * loop per area that goes through all of its groups. Groups come from the game data, never hand-tuned (s573).
 *
 * Levels (owner s574): a family's level is its spawn-weighted range, the middle ~80% of its spawns by the game's pick odds
 * (`SpawnTable.sets[].w`, catalog `pickShares`), with the rare monsters outside it named, held up only by a level gate on
 * the way in (owner s677 gate rule). That way in is the front door: a key, pass or stat way in counts as open (`frontDoorKit`,
 * P13). A harder group on the approach is a route note, never a raise (P12), and the loop's own group is never that group.
 * Towns make none (owner s469). Client guidance, not game content (ADR-0021).
 *
 * Gates (owner s571, mmud/docs/systems/client-navigation.md "Loop families, requirement steps, key doors"; owner s760): keys,
 * levers, openers and jumps are requirement steps a loop takes, never a reason to split it. A group's rooms past such a gate are on
 * its one lap (`gateTreeAt`), which Travel's errands open and its jump ask covers (s637/s638).
 *
 * Moving rooms (owner s581, `nav/roomDrift.ts`): the builder plans as a character the room spells leave put (`driftFit`),
 * so Crystal Lake and the White Forest keep their loops; a loop through them lifts its floor to their level and names the
 * rest of who they leave put (`FamilyWhy.stay`: a boat, an alignment). The runner judges the real character on start.
 */

import { exitLands, movesOf, type RoomGraph } from "../model/stream/room-graph.js";
import type { CommandNeed } from "./gates.js";
import type { SpawnTable } from "./catalog.js";
import { alignmentRanges, andList, clusters, darkestOf, fewMonstersWords, lapEarns, lapFightsFrom, lapFrailFrom, lapGatesWhy, lapSupplyTotal, monsterLevel, SERVICE_REACH, LAP_MIN_ROOMS, STARVED_SUPPLY, loopService, servicesFor, servicesWords, tour, type LoopService, type LoopWhy, type ServiceKind } from "./generate.js";
import type { LoopEntry, LoopLevel } from "./loops.js";
import { isRoute, nearestOfEachByLevel, planRoute, routeTreesByLevel, waivedReach, type RouteStep, type RouteTreeFrom, type Traveller } from "./route.js";
import { lapShut } from "./routeLevers.js";
import { evilWords, mergeStays, stayWords, type RoomStay } from "./roomDrift.js";
import type { EvilBand } from "./alignment.js";

/**
 * Every catalogue lap's budget, a group's and the area's Whole Area: none (owner s722, "Yes, no cap"; was 150 and 400, our
 * choices with no game reason). It walks every room of its scope it can reach; a room kept out by a bar, gate, boat or
 * alignment stays out with its why, never for length. On the BYO data the longest lap is about 2,200 steps.
 */
export const COMPLETE_BUDGET = Number.POSITIVE_INFINITY;
/**
 * Loop names other than a group's own "<Area>: <label>", kept here so a rename is one line. `area`: an area's lap of all its
 * groups, "Whole Area" (owner s759 pick c).
 */
export const COMPLETE_NAME = {
  area: (area: string) => `${area}: Whole Area`,
};
/** The share of a family's spawns its level range holds: the middle 80% (owner s574). */
export const RANGE_TAIL = 0.1;
/** Boss rule (owner s573): a game-limit 1 or 2 monster worth this much experience or more... */
// cap: internal boss rule (owner s573): 1000 experience marks a boss
export const BOSS_EXP_MIN = 1000;
/** ...or a game-limit monster this many levels above the next one of its group (the Labyrinth's gigantic black ooze). */
export const BOSS_LEVEL_GAP = 8;
/**
 * Small groups (owner s579, `SYS-platform-beta/nav-loop-family-small-groups`): a group with fewer than `LAP_MIN_ROOMS` rooms
 * joins the nearest family of its area within this many steps of it, when its monsters suit that family's level. Two: a lap
 * reaches a room with at most one empty room between it and the group (`clusters`), so a farther lair would be counted, not walked.
 */
export const FOLD_STEPS = 2;
/**
 * A folded lair above its family lifts the loop's floor to its monster's level less this (owner s468, kept s579: the arena's
 * cave bear, L6, is not for level 1, fine for 2-3). It also sets which lairs suit a family: one whose lift would pass the
 * family's top stays out (on the area's Complete loop only).
 */
export const LAIR_TOP_GAP = 4;
/**
 * A room whose own monster is made again at every step in (`SpawnTable.own`) gets a lap of its own, one step out and back,
 * unless a loop of at most this many steps walks it already (`SYS-platform-beta/nav-cave-worm-loop`, main s875).
 */
// cap: internal at a step a second a longer lap meets the monster less than once in 100 seconds, so the room is as good as unlisted
export const OWN_LAP_NEAR = 100;
/** The highest level the reach search tries when a family's own floor can't get there (a level-gated way in). */
// cap: internal the reach search stops at level 100, past any level a family gates on
export const REACH_CAP = 100;
/** A stat high enough that every roll on it passes: the front door's (`frontDoorKit`). */
// cap: internal past any stat or HP a room test asks for, so a stat-gated way in counts as open for the level floor
const ANY_STAT = 10_000;

/**
 * The traveller a loop's level floor is found for (`SYS-platform-beta/nav-loop-opens-item-front-door`, owner s677 gate rule):
 * one who carries every item an exit asks for (a key, a pass, an opener's item) and has the stats every roll wants, so a key,
 * pass or stat way in counts as open and a back-door level gate never sets the loop. Read from the exits' own gate fields,
 * never a per-area list. A level, class, race, alignment, quest or fee test still turns this traveller away. For the floor
 * and the approach's notes only: the lap the runner walks is planned without it, and the runner judges the real character.
 */
export function frontDoorKit(graph: RoomGraph): Pick<Traveller, "items" | "str" | "agi" | "picklocks" | "traps" | "picklock" | "maxHp" | "jumps"> {
  const items = new Set<string>();
  const needs = (list: readonly CommandNeed[] | undefined) => {
    for (const n of list ?? []) if (n.k === "carry" && n.has) items.add(n.item);
  };
  for (const room of graph.rooms.values()) {
    for (const exit of movesOf(room)) {
      const g = exit.gate;
      if (!g) continue;
      if (g.k === "key") items.add(g.item);
      if ((g.k === "door" || g.k === "locked") && g.key) items.add(g.key);
      if (g.k === "command") needs(g.needs);
      for (const o of [...(g.k === "door" ? g.lever ?? [] : []), ...(g.k === "hidden" ? g.open ?? [] : [])]) {
        if (o.item) items.add(o.item);
        needs(o.needs);
      }
    }
  }
  return { items: [...items].sort(), str: ANY_STAT, agi: ANY_STAT, picklocks: ANY_STAT, traps: ANY_STAT, picklock: true, maxHp: ANY_STAT, jumps: true };
}

/** Every remote lock's id in the graph: the concealed exits and doors a lever, switch or phrase elsewhere opens. */
export function remoteLocks(graph: RoomGraph): ReadonlySet<string> {
  const out = new Set<string>();
  for (const room of graph.rooms.values()) {
    for (const exit of movesOf(room)) {
      const g = exit.gate;
      if ((g?.k === "hidden" || g?.k === "door") && g.remote) out.add(g.remote.id);
    }
  }
  return out;
}

/** Why a family loop is what it is: kept on `LoopWhy.family`. */
export interface FamilyWhy {
  kind: "family" | "complete";
  /** The family's spawn-weighted range (`RANGE_TAIL`), before the approach or a gate raises it. */
  range: LoopLevel;
  /** Monsters of the family outside its range, named on the row: "skeleton L8", "giant roc L65 (unique)". */
  rarely: string[];
  /** The family's boss by the data rule (owner s573), when it has one: on every lap of the family. */
  boss?: { name: string; level: number | null };
  /** Other groups' bosses the lap passes, besides `boss` (a Whole Area walks several groups; `nav-loop-monster-rules`):
   *  each group's own boss by the same rule. Skip the Boss leaves the room for these too. */
  bosses?: { name: string; level: number | null }[];
  /** The hardest group the approach from the start room crosses, when it is harder than the loop's floor: its name and area.
   *  A route note only (owner s677, P12): it never raises the loop's level, and the note carries no level. */
  route?: { group: string; area: string };
  /** The harder group the back way crosses, when one without the front door's need walks it and the front door's way doesn't
   *  cross it (SYS-platform-beta/nav-route-note-keyless-way, owner s713): `item` = the front door's one item, when it needs one. */
  backRoute?: { group: string; area: string; item?: string };
  /** The lowest level the way in is open to, when a level-gated exit keeps the family's own floor out (Negative Power Plane). */
  opens?: number;
  /** The way in when only the front door gets there (`SYS-platform-beta/nav-loop-locked-door-laps`, Rocky Valley's Massive
   *  Doors): the items its gates ask for and whether a lock on it can be picked. Without one, there is no way in at all.
   *  `lever`: an exit on it opens from another room (a lever, switch or phrase; SYS-platform-beta/nav-remote-openers-loops). */
  door?: { items: string[]; pick: boolean; quest?: boolean; evil?: EvilBand; lever?: true };
  /** The strongest folded lair on the lap, when it lifted the floor (`LAIR_TOP_GAP`): its monster, level and the new floor. */
  lair?: { name: string; level: number; from: number };
  /** Who the lap's moving rooms leave put (`nav/roomDrift.ts` mergeStays), when it passes any: its level floor, kit, alignment. */
  stay?: RoomStay;
  /** Who the approach's moving rooms leave put, when it has no way round them (Arlysia: the Frozen Cavern's Dark Hole). */
  wayStay?: RoomStay;
  /** How many of the family's (or area's) rooms its laps take in, out of how many. */
  rooms: { on: number; of: number };
  /**
   * A lap through a gate (`gateTreeAt`): the same loop over the rooms walkable without the gate, run when the character can't
   * meet the gate (owner s761 "Fall back to open loop"; `openSideOf`). None when those rooms make no lap.
   */
  openSide?: LoopEntry;
  /**
   * The lap starts behind a gate (`gateTreeAt`; SYS-platform-beta/nav-gated-loop-approach-errands): the way to the loop aims at
   * its first room, so Travel's errands for the gate (fetch, buy, script, jump) run on the approach (owner s760 design).
   */
  behindGate?: true;
  /**
   * A gated loop's gate-key droppers from the game's drop rows (`nav/gateDrops.ts` markGateDrops;
   * SYS-platform-beta/nav-gated-loop-drop-steer, owner s763): under LOOPDROPS `seen` its approach may fight there for the key.
   */
  gateDrops?: { item: string; monster: string }[];
}

/** The loop a character who can't meet its gate runs instead (owner s761): its open side, under the loop's own id and name. */
/**
 * The rooms the way to a loop aims at (SYS-platform-beta/nav-gated-loop-approach-errands): a lap that starts behind a gate
 * (`FamilyWhy.behindGate`) is reached at its first room, so the approach meets the gate and runs its errand; any other lap at
 * whichever of its rooms is nearest. A loop's open side never carries the flag, so it keeps the nearest room.
 */
export function approachGoals(entry: Pick<LoopEntry, "steps" | "why">): string[] {
  if (entry.why?.family?.behindGate && entry.steps.length > 0) return [entry.steps[0].from];
  return entry.steps.map((s) => s.from);
}

/**
 * The steps from the player's room to where a loop's plan starts, null when the plan has no walk there
 * (SYS-platform-beta/travel-list-gated-loop-dead-start): the plan's own goals (`approachGoals`), else its open side's, as
 * `withOpenSide` plans. The list measured every lap room, so a lap whose gate the character can't meet (a level 12 at a
 * levels 1-10 gate) but with a room outside it was offered with steps and then refused at Start.
 */
export function loopDistance(entry: LoopEntry, distanceTo: (rooms: readonly string[]) => number | null): number | null {
  const open = openSideOf(entry);
  return distanceTo(approachGoals(entry)) ?? (open ? distanceTo(approachGoals(open)) : null);
}

/** The items an approach's errands put in hand (a bought key or gear, each fetched key): the lap is judged carrying them. */
export function errandItems(trip: { buy?: { item: string }; fetch?: readonly { item: string }[] }): string[] {
  return [...(trip.buy ? [trip.buy.item] : []), ...(trip.fetch ?? []).map((f) => f.item)];
}

export function openSideOf(entry: LoopEntry): LoopEntry | null {
  const open = entry.why?.family?.openSide;
  return open ? { ...open, id: entry.id, name: entry.name } : null;
}

/**
 * Plans `pick` with `plan`; a loop whose plan fails and that has an open side (`openSideOf`) is planned again as that side,
 * the failed plan's reason kept as `openSide` (owner s761 "Fall back to open loop"). When the open side fails too, the
 * first reason stands.
 */
export function withOpenSide<K extends string, Pick extends { kind: K; entry: unknown }, Plan extends object>(
  pick: Pick,
  plan: (pick: Pick) => Plan | string,
): (Plan & { openSide?: string }) | string {
  const first = plan(pick);
  if (typeof first !== "string" || pick.kind !== "loop") return first;
  const open = openSideOf(pick.entry as LoopEntry);
  if (!open) return first;
  const second = plan({ ...pick, entry: open });
  return typeof second === "string" ? first : { ...second, openSide: first };
}

/**
 * Why a loop can't be run by this character, whatever a run fetches first (`lapShut`), or null: its lap is shut and so is its
 * open side, which `withOpenSide` would run instead. The one check for Suggested, a loop row's reason and the plan at Start.
 */
export function loopShut(graph: RoomGraph, entry: LoopEntry, who: Traveller): string | null {
  const why = lapShut(graph, entry.steps, who);
  const open = why ? openSideOf(entry) : null;
  return open && !lapShut(graph, open.steps, who) ? null : why;
}

/** How a family's way in is open: walked (false), by the front door's kit (true), or only past a quest step or alignment gate. */
type Door = boolean | "tests";

interface Spread {
  range: LoopLevel;
  /** The weighted middle: a group's "about L43" on an approach. */
  mid: number;
  rarely: string[];
  boss?: { name: string; level: number | null };
}

/** Levelled monsters of `sets`, each by its share (each set counts once, or by `per`), for the spread. */
function spreadOf(table: SpawnTable, sets: readonly number[], per?: ReadonlyMap<number, number>): Spread | null {
  const by = new Map<number, number>();
  for (const si of sets) {
    const s = table.sets[si];
    const scale = per?.get(si) ?? 1;
    s.m.forEach((i, k) => by.set(i, (by.get(i) ?? 0) + scale * (s.w ? s.w[k] : 1 / s.m.length)));
  }
  const boss = bossOf(table, [...by.keys()]);
  // The boss is named on its own line, never in the range (s577: the Labyrinth read L13-58 for its ooze).
  const levelled = [...by].map(([i, w]) => ({ i, w, level: monsterLevel(table, i) })).filter((x): x is { i: number; w: number; level: number } => x.level !== null && x.w > 0 && table.monsters[x.i].name !== boss?.name);
  const total = levelled.reduce((t, x) => t + x.w, 0);
  if (total <= 0) return null;
  levelled.sort((a, b) => a.level - b.level || a.i - b.i);
  const at = (q: number) => {
    let cum = 0;
    for (const x of levelled) if ((cum += x.w / total) >= q - 1e-9) return x.level;
    return levelled[levelled.length - 1].level;
  };
  const min = at(RANGE_TAIL), max = at(1 - RANGE_TAIL), mid = at(0.5);
  const named = new Set<string>();
  const rarely: string[] = [];
  for (const x of levelled) {
    const m = table.monsters[x.i];
    if ((x.level >= min && x.level <= max) || named.has(m.name) || m.name === boss?.name) continue;
    named.add(m.name);
    rarely.push(`${m.name} L${x.level}${m.lim === 1 ? " (unique)" : ""}`);
  }
  return { range: min === max ? { min } : { min, max }, mid, rarely, ...(boss ? { boss } : {}) };
}

const bossWords = (b: { name: string; level: number | null }) => `${b.name}${b.level !== null ? ` (L${b.level})` : ""}`;

/** The why line naming the other groups' bosses on a lap (one, or a list), after the named boss when there is one. */
function bossesWords(bosses: readonly { name: string; level: number | null }[], named: boolean): string {
  const list = andList(bosses.map(bossWords));
  if (bosses.length === 1) return named ? `Another group in the area has its own boss: ${list}.` : `One group in the area has a boss: ${list}.`;
  return named ? `Other groups in the area have their own bosses: ${list}.` : `Groups in the area have their own bosses: ${list}.`;
}

/**
 * The group's boss by the data rule (owner s573): not a limit-0 monster (the Templar) nor a 500-experience one. A group of one
 * monster has none: it is that monster's group, not a group with a boss in it (s577: the Negative Power Plane's necromancer).
 */
function bossOf(table: SpawnTable, monsters: readonly number[]): { name: string; level: number | null } | undefined {
  if (new Set(monsters.map((i) => table.monsters[i].name)).size < 2) return undefined;
  const levels = monsters.map((i) => ({ i, level: monsterLevel(table, i) }));
  let best: { name: string; level: number | null; exp: number } | undefined;
  for (const { i, level } of levels) {
    const m = table.monsters[i];
    if (!m.lim) continue;
    const big = m.lim <= 2 && (m.exp ?? 0) >= BOSS_EXP_MIN;
    const next = Math.max(-Infinity, ...levels.filter((o) => o.i !== i && o.level !== null).map((o) => o.level!).filter((l) => level === null || l <= level));
    const above = level !== null && next > -Infinity && level - next >= BOSS_LEVEL_GAP;
    if ((big || above) && (!best || (m.exp ?? 0) > best.exp)) best = { name: m.name, level, exp: m.exp ?? 0 };
  }
  return best ? { name: best.name, level: best.level } : undefined;
}

/**
 * A small group's strongest level when it may fold into a family (owner s579): every monster levelled, none a boss by the
 * s573 rule (a limit-1/2 monster worth BOSS_EXP_MIN+) and not all calm (shopkeepers, trainers). Null: Complete only.
 */
function lairTop(table: SpawnTable, si: number): number | null {
  const s = table.sets[si];
  if (calmSet(table, si)) return null;
  let top = -Infinity;
  for (const i of s.m) {
    const m = table.monsters[i], level = monsterLevel(table, i);
    if (level === null || (m.lim && m.lim <= 2 && (m.exp ?? 0) >= BOSS_EXP_MIN)) return null;
    top = Math.max(top, level);
  }
  return top > -Infinity ? top : null;
}

/** The family whose rooms lie fewest steps (up to FOLD_STEPS out along exits) from `rooms`; ties go to the first. */
function nearestFamily<F extends { rooms: readonly string[] }>(rooms: readonly string[], families: readonly F[], neighbours: (key: string) => string[]): F | undefined {
  if (families.length === 0) return undefined;
  const owner = new Map<string, number>();
  families.forEach((f, n) => f.rooms.forEach((k) => owner.has(k) || owner.set(k, n)));
  const seen = new Set(rooms);
  let edge = [...rooms];
  for (let d = 1; d <= FOLD_STEPS && edge.length > 0; d++) {
    const next: string[] = [];
    for (const k of edge) for (const n of neighbours(k)) if (!seen.has(n)) (seen.add(n), next.push(n));
    const hit = next.map((k) => owner.get(k)).filter((n): n is number => n !== undefined);
    if (hit.length > 0) return families[Math.min(...hit)];
    edge = next;
  }
  return undefined;
}

/** Whether a set's monsters all leave a non-evil character alone (`calm`): a town's guards don't make a route hard. */
const calmSet = (table: SpawnTable, si: number) => table.sets[si].m.every((i) => table.monsters[i].calm);

const slug = (t: string) => t.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? "" : "s"}`;
const levelWords = (l: LoopLevel) => (l.max === undefined || l.max === l.min ? `L${l.min}` : `L${l.min}-${l.max}`);

/** A family's name: its two most common monsters by spawn share ("orc rogue and orc thug"), then "and more". */
function familyLabel(table: SpawnTable, si: number): string {
  const s = table.sets[si];
  const names: { name: string; w: number }[] = [];
  s.m.forEach((i, k) => {
    const name = table.monsters[i].name;
    const w = s.w ? s.w[k] : 1;
    const had = names.find((n) => n.name === name);
    if (had) had.w += w;
    else names.push({ name, w });
  });
  names.sort((a, b) => b.w - a.w || a.name.localeCompare(b.name));
  const top = names.slice(0, 2).map((n) => n.name);
  return names.length > 2 ? `${top.join(", ")} and more` : top.join(" and ");
}

/** A set's monster names with their pick shares, most common first. */
function sharesOf(table: SpawnTable, si: number): Map<string, number> {
  const s = table.sets[si];
  const by = new Map<string, number>();
  s.m.forEach((i, k) => by.set(table.monsters[i].name, (by.get(table.monsters[i].name) ?? 0) + (s.w ? s.w[k] : 1)));
  return by;
}

/**
 * The area's family names, told apart (s577 problem 7: the Negative Power Plane's sets 514 and 515 both read the same two-monsters-and-more name; 514 is 515 plus one more monster). A clashing name adds the monster only it has among
 * the clashing sets, the most common such (a trailing with-monster clause); the set with none keeps the plain name. Sets that
 * still clash (the same monsters) are numbered.
 */
export function familyLabels(table: SpawnTable, sets: readonly number[]): Map<number, string> {
  const out = new Map(sets.map((si) => [si, familyLabel(table, si)]));
  const settle = (labelled: Map<number, string>, add: (si: number, clash: number[]) => string | undefined) => {
    const by = new Map<string, number[]>();
    for (const [si, l] of labelled) by.set(l, [...(by.get(l) ?? []), si]);
    for (const [l, clash] of by) {
      if (clash.length < 2) continue;
      for (const si of clash) {
        const extra = add(si, clash);
        if (extra !== undefined) labelled.set(si, `${l}${extra}`);
      }
    }
  };
  settle(out, (si, clash) => {
    const others = clash.filter((o) => o !== si).map((o) => sharesOf(table, o));
    const own = [...sharesOf(table, si)].map(([name, w]) => ({ name, w, in: others.filter((o) => o.has(name)).length })).filter((x) => x.in < others.length);
    own.sort((a, b) => a.in - b.in || b.w - a.w || a.name.localeCompare(b.name));
    return own.length ? `, with ${own[0].name}` : undefined;
  });
  settle(out, (si, clash) => {
    const n = [...clash].sort((a, b) => a - b).indexOf(si);
    return n > 0 ? ` (group ${n + 1})` : undefined;
  });
  return out;
}

/** One place of an area: its name in the Loops list, its spawn groups and their rooms in this place. */
export interface AreaPlace {
  name: string;
  sets: number[];
  rooms: Map<number, string[]>;
}

/**
 * An area name's places (`SYS-platform-beta/nav-area-name-collision`, owner s599). The game gives two far-apart places the
 * same name (a Graveyard by Silvermere and one by the Tomb; Dark Cave, Stone Tunnel). Each connected stretch of the area's
 * rooms goes to the map most of its rooms are on, and each map is a place. A stretch over a map's edge stays with its
 * own map (Dragon's Teeth Hills, Redstone Tunnel), and a place under `LAP_MIN_ROOMS` rooms joins the largest one. The place
 * nearest the start keeps the plain name (and its loop ids); each other is "<area> near <the area it is reached from>"
 * on the way from the start, or the area most of its exits lead to when there is no way in.
 */
export function areaPlaces(
  area: string,
  sets: readonly number[],
  roomsOf: ReadonlyMap<number, readonly string[]>,
  neighbours: (room: string) => readonly string[],
  look: {
    cost?: (room: string) => number | undefined;
    routeTo?: (goals: readonly string[]) => { steps: readonly { from: string }[] } | null;
    areaOf?: (room: string) => string | undefined;
    proper?: ReadonlySet<string>;
  } = {},
): AreaPlace[] {
  const setOf = new Map<string, number>();
  for (const si of sets) for (const k of roomsOf.get(si) ?? []) setOf.set(k, si);
  const whole = (): AreaPlace[] => [{ name: area, sets: [...sets], rooms: new Map(sets.map((si) => [si, [...(roomsOf.get(si) ?? [])]])) }];
  const up = new Map([...setOf.keys()].map((k) => [k, k]));
  const root = (k: string): string => {
    const p = up.get(k)!;
    if (p === k) return k;
    const r = root(p);
    up.set(k, r);
    return r;
  };
  for (const k of setOf.keys()) for (const n of neighbours(k)) if (up.has(n)) up.set(root(k), root(n));
  const stretches = new Map<string, string[]>();
  for (const k of setOf.keys()) stretches.set(root(k), [...(stretches.get(root(k)) ?? []), k]);
  const mapOf = (k: string) => Number(k.split(":")[0]);
  const byMap = new Map<number, string[]>();
  for (const rooms of stretches.values()) {
    const count = new Map<number, number>();
    for (const k of rooms) count.set(mapOf(k), (count.get(mapOf(k)) ?? 0) + 1);
    const map = [...count].sort((a, b) => b[1] - a[1] || a[0] - b[0])[0][0];
    byMap.set(map, [...(byMap.get(map) ?? []), ...rooms]);
  }
  if (byMap.size < 2) return whole();
  const groups = [...byMap].sort((a, b) => b[1].length - a[1].length || a[0] - b[0]).map(([map, rooms]) => ({ map, rooms }));
  for (const g of groups.slice(1)) if (g.rooms.length < LAP_MIN_ROOMS) (groups[0].rooms.push(...g.rooms), (g.rooms = []));
  const kept = groups.filter((g) => g.rooms.length > 0);
  if (kept.length < 2) return whole();
  const near = (rooms: readonly string[]) => Math.min(...rooms.map((k) => look.cost?.(k) ?? Infinity));
  kept.sort((a, b) => near(a.rooms) - near(b.rooms) || b.rooms.length - a.rooms.length || a.map - b.map);
  const the = (n: string) => (n.startsWith("The ") || look.proper?.has(n) ? n : `the ${n}`);
  const entered = (rooms: readonly string[]): string | undefined => {
    const steps = look.routeTo?.(rooms)?.steps ?? [];
    for (let i = steps.length - 1; i >= 0; i--) {
      const a = look.areaOf?.(steps[i].from);
      if (a && a !== area) return a;
    }
    const mine = new Set(rooms);
    const count = new Map<string, number>();
    for (const k of rooms) for (const n of neighbours(k)) {
      const a = mine.has(n) ? undefined : look.areaOf?.(n);
      if (a && a !== area) count.set(a, (count.get(a) ?? 0) + 1);
    }
    return [...count].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0]?.[0];
  };
  const names = new Set<string>();
  return kept.map((g, n) => {
    const from = n === 0 ? undefined : entered(g.rooms);
    let name = n === 0 ? area : from ? `${area} near ${the(from)}` : `${area} ${n + 1}`;
    for (let i = 2; names.has(name); i++) name = `${area} ${n + i}`;
    names.add(name);
    const rooms = new Map<number, string[]>();
    for (const k of g.rooms) rooms.set(setOf.get(k)!, [...(rooms.get(setOf.get(k)!) ?? []), k]);
    return { name, sets: sets.filter((si) => rooms.has(si)), rooms };
  });
}

export type FamilyContext = {
  graph: RoomGraph;
  table: SpawnTable;
  here: string;
  banks: readonly string[];
  temples: readonly string[];
  trainers: readonly string[];
  serviceName?: (room: string) => string | undefined;
  towns?: ReadonlySet<string>;
  dark?: ReadonlySet<string>;
  darkLight?: ReadonlyMap<string, number>;
  /** Every room's area (`areas.ts` assignAreas), for the area a far place is entered from (`areaPlaces`). */
  areaOf?: (room: string) => string | undefined;
  /** Area names said without "the": towns and settlements (`loopRegions.ts` regionNames). */
  proper?: ReadonlySet<string>;
  /** Build progress (SYS-platform-beta/update-progress-not-clock): called before each place's loops with the places done so far, then once with all done. */
  onPlace?: (done: number, total: number) => void;
};

/** The rooms of its group each built lap walks, the ones that make nothing too: what a lap is chosen by. Its card counts the rest alone. */
const groupRoomsOf = new WeakMap<LoopEntry, readonly string[]>();
const groupRooms = (l: LoopEntry | null): readonly string[] => (l && groupRoomsOf.get(l)) ?? [];

/** The catalogue's loops: every area's families, its Complete loop first. Each area's loops sit together, areas A-Z. */
export function familyLoops(ctx: FamilyContext): LoopEntry[] {
  const { graph, table } = ctx;
  if (!graph.rooms.has(ctx.here)) return [];
  // One route tree from the start per level tried (s578: a search per lap was most of a 13 s build), and one reverse search
  // per service kind and level for every lap's nearest bank, temple and trainer (walked as one the moving rooms leave put:
  // the loop's own conditions already say who that is).
  // Levels that judge every exit alike share a tree (`routeTreesByLevel`).
  // The card's "of N" counts only rooms with a way in (main s795s): a room nothing in the data leads into, even with every gate
  // waived, is left out of N, by the rule that leaves such a Travel destination off the list (`route.ts` waivedReach).
  const anyWay = waivedReach(graph, ctx.here);
  const withWayIn = (rooms: readonly string[]) => rooms.filter((k) => anyWay.has(k)).length;
  const treeAt = routeTreesByLevel(graph, ctx.here, { driftFit: {} });
  const reachAt = (level: number) => treeAt(level).costs;
  // The front door's trees (`frontDoorKit`): the level floor and the approach's notes, never the lap.
  // A concealed exit or door a lever, switch or phrase in another room opens counts as open at the front door too
  // (SYS-platform-beta/nav-remote-openers-loops, main s789): a group whose only way in is such an exit (Volcano,
  // Undermountain) gets a loop, and Travel's approach works the opener on the way (`routeOrLevers`).
  const opened = remoteLocks(graph);
  const kit = { ...frontDoorKit(graph), opened };
  const doorTreeAt = routeTreesByLevel(graph, ctx.here, { driftFit: {}, ...kit });
  // The gates a lap goes through (owner s571 requirement steps; s760: fetch the key, work the switch or lever on the way): the front
  // door's items, which Travel's errands get (a key bought or fetched, a lever pulled, an opener held up), and jumps, which the
  // run asks the player to accept once per loop (`lapJumpOf`, owner s638; Building Rooftop, main s760 under that rule).
  // A jump is judged at the front door's Agility and HP (a sure pass), so the lap is planned through it; the runner asks the
  // real character (`jumpText`, loop = true). Strength and other stat rolls stay shut: no errand or ask covers them.
  // A concealed exit or door a lever, switch or phrase in another room opens (`RemoteLock`) counts as opened too
  // (`SYS-platform-beta/nav-remote-openers-loops`, main s788 under owner s760): the runner works its opener on the way, each
  // lap (`lapNoWay`, travel.ts `lapRoute`), and a failed roll there (the Plaster Hallway winch) is the run's own refusal.
  const gateKit = { items: kit.items, agi: kit.agi, maxHp: kit.maxHp, jumps: true, opened };
  const gateTreeAt = routeTreesByLevel(graph, ctx.here, { driftFit: {}, ...gateKit });
  // A level's three kinds are asked for together (every lap wants all three), so its reverse moves are judged once; levels
  // whose exits judge alike share the answer.
  const nearestAt = nearestOfEachByLevel(graph, [ctx.banks, ctx.temples, ctx.trainers], { driftFit: { free: "all" } }, SERVICE_REACH);
  // The catalogue is every character's, so a way through an alignment gate is found apart, once for each gate's own range, and
  // the card judges it (`servicesFor`; SYS-platform-beta/nav-card-temple-alignment-gate).
  const throughAt = alignmentRanges(graph).map((evil) => ({ evil, at: nearestOfEachByLevel(graph, [ctx.banks, ctx.temples, ctx.trainers], { driftFit: { free: "all" }, evilBands: [evil] }, SERVICE_REACH) }));
  const servicesAt = (level: number, from: string) => (["bank", "temple", "trainer"] as ServiceKind[]).map((kind, i) =>
    loopService(kind, nearestAt(level)[i].get(from), throughAt.map(({ evil, at }) => ({ evil, near: at(level)[i].get(from) })),
      (room) => ctx.serviceName?.(room) ?? graph.rooms.get(room)?.name ?? room));
  // The last front door (`SYS-platform-beta/nav-loop-quest-alignment-front-door`, Great Pyramid, Silverwood Forest): the kit plus
  // every quest step and alignment test passed. Only for a way in neither the walk nor `doorTreeAt` has: never a floor.
  const testTreeAt = routeTreesByLevel(graph, ctx.here, { driftFit: {}, ...kit, passesTests: true });
  const lapCtx = { ...ctx, treeAt, doorTreeAt, testTreeAt, servicesAt };
  const roomsOf = new Map<number, string[]>();
  // In the map's order: equal choices go to the first room, so an order of the table's own would change routes.
  for (const key of graph.rooms.keys()) {
    const si = table.listed?.[key] ?? table.rooms[key];
    const area = si === undefined ? undefined : table.areas[table.sets[si].a];
    if (si === undefined || area === undefined || ctx.towns?.has(area)) continue;
    roomsOf.set(si, [...(roomsOf.get(si) ?? []), key]);
  }
  /** The ones that make monsters; the rest only join the parts of a loop (loop-empty-rooms-counted). */
  const live = (rooms: readonly string[]) => rooms.filter((k) => table.rooms[k] !== undefined);
  const neighbours = (key: string) => (graph.rooms.get(key)?.exits ?? []).map(exitLands).filter((to) => to !== key && graph.rooms.has(to));
  // A small group cut off by an area line from a group rolling the very same monsters is one group with it, in the larger
  // side's area (owner s579): the Newhaven Arena's two rooms and the Dungeon's rooms behind its gate.
  const signature = (si: number) => `${table.sets[si].m.join(",")}|${(table.sets[si].w ?? []).join(",")}`;
  const bySignature = new Map<string, number[]>();
  for (const si of roomsOf.keys()) bySignature.set(signature(si), [...(bySignature.get(signature(si)) ?? []), si]);
  for (const twins of bySignature.values()) {
    if (twins.length < 2) continue;
    for (const si of [...twins].sort((a, b) => roomsOf.get(a)!.length - roomsOf.get(b)!.length || a - b)) {
      const mine = roomsOf.get(si);
      if (!mine || mine.length >= LAP_MIN_ROOMS) continue;
      const touching = new Set(mine.flatMap(neighbours));
      const into = twins
        .filter((o) => o !== si && roomsOf.has(o) && roomsOf.get(o)!.length > mine.length && roomsOf.get(o)!.some((k) => touching.has(k) || neighbours(k).some((n) => mine.includes(n))))
        .sort((a, b) => roomsOf.get(b)!.length - roomsOf.get(a)!.length || a - b)[0];
      if (into === undefined) continue;
      roomsOf.set(into, [...roomsOf.get(into)!, ...mine]);
      roomsOf.delete(si);
    }
  }
  const byArea = new Map<string, number[]>();
  for (const si of roomsOf.keys()) {
    const area = table.areas[table.sets[si].a];
    byArea.set(area, [...(byArea.get(area) ?? []), si]);
  }
  // The lowest level from `min` up whose reach takes in a lap's worth of `rooms`: the family's floor, unless a level-gated
  // exit on the way keeps it out (the Negative Power Plane's vortex wants level 40). Gates rise with level past the floor,
  // so the search halves; null: no level up to REACH_CAP gets there.
  const enough = (level: number, rooms: readonly string[], at = reachAt) => {
    const r = at(level);
    let n = 0;
    for (const k of rooms) if (r.has(k) && ++n >= LAP_MIN_ROOMS) return true;
    return false;
  };
  const opensAt = (min: number, rooms: readonly string[], at = reachAt): number | null => {
    if (enough(min, rooms, at)) return min;
    if (!enough(REACH_CAP, rooms, at)) return null;
    let lo = min, hi = REACH_CAP;
    while (hi - lo > 1) {
      const mid = (lo + hi) >> 1;
      if (enough(mid, rooms, at)) hi = mid;
      else lo = mid;
    }
    return hi;
  };
  // The lowest level from `min` up whose reach takes in every one of `rooms` (an area's Complete, owner s722 pick (b)): null
  // when no level up to REACH_CAP does. Halves like `opensAt`; a level cap on the way (the Newhaven Arena) can make reach
  // shrink with level, so the answer is a level that covers, not always the very lowest.
  const coversAt = (min: number, rooms: readonly string[], at = reachAt): number | null => {
    const all = (level: number) => { const r = at(level); return rooms.every((k) => r.has(k)); };
    if (all(min)) return min;
    if (!all(REACH_CAP)) return null;
    let lo = min, hi = REACH_CAP;
    while (hi - lo > 1) {
      const mid = (lo + hi) >> 1;
      if (all(mid)) hi = mid;
      else lo = mid;
    }
    return hi;
  };
  // The loop's level floor: the front door's (a key, pass or stat way in is open), never above the walk's own way in.
  const floorAt = (min: number, rooms: readonly string[], open: number) => Math.min(open, opensAt(min, rooms, (l) => doorTreeAt(l).costs) ?? open);
  // The way in to `rooms`: the walk's own, else the front door's alone (`SYS-platform-beta/nav-loop-locked-door-laps`): a family
  // only a key or a picked lock gets to (Rocky Valley's Massive Doors) is built on the front door's tree and its card names the
  // door; its lap is still walked as the catalogue's traveller (`frontDoorKit` only gets there). Null: no way in at all.
  // A way in only a quest step or an alignment gate opens is built on `testTreeAt` (door "tests"), its card naming them.
  // `find`: a lap's worth of the rooms (`opensAt`), or every one of them (`coversAt`).
  const wayIn = (min: number, rooms: readonly string[], find: typeof opensAt = opensAt): { open: number; door: Door } | null => {
    const open = find(min, rooms);
    if (open !== null) return { open, door: false };
    const door = find(min, rooms, (l) => doorTreeAt(l).costs);
    if (door !== null) return { open: door, door: true };
    const tests = find(min, rooms, (l) => testTreeAt(l).costs);
    return tests === null ? null : { open: tests, door: "tests" };
  };
  const wayTreeAt = (door: Door) => (door === "tests" ? testTreeAt : door ? doorTreeAt : treeAt);
  // The room spells that move people in these rooms: a lap walks its own family's moving rooms at no extra cost.
  const driftsOf = (rooms: readonly string[]) => new Set(rooms.flatMap((k) => graph.rooms.get(k)?.drift?.what ?? []));
  const out: LoopEntry[] = [];
  const places = [...byArea].flatMap(([area, sets]) => areaPlaces(area, sets, roomsOf, neighbours, {
    cost: (k) => reachAt(REACH_CAP).get(k), routeTo: (goals) => treeAt(REACH_CAP).routeTo(goals), areaOf: ctx.areaOf, proper: ctx.proper,
  }));
  places.sort((a, b) => a.name.localeCompare(b.name));
  // A room's own monster, remade at each step in (`SpawnTable.own`): step out to a neighbour and back. Its level is the
  // monster's, and a neighbour with a harder one is not stepped into, so the level holds for both rooms. A way in that no
  // character of that level or above has, by any door (the Crypt's mummy: level 10 only), makes no loop.
  const ownLap = (key: string, area: string): LoopEntry | null => {
    const own = table.own![key], si = table.rooms[key], level = monsterLevel(table, own);
    if (si === undefined || level === null) return null;
    const laps: LoopEntry[] = [];
    for (const beside of new Set(neighbours(key))) {
      const crossed = table.rooms[beside] === undefined ? null : spreadOf(table, [table.rooms[beside]]);
      if (crossed && (crossed.range.max ?? crossed.range.min) > level) continue;
      const rooms = [key, beside], way = wayIn(level, rooms, coversAt);
      if (!way) continue;
      const { open, door } = way;
      const floor = door ? open : Math.min(open, coversAt(level, rooms, (l) => doorTreeAt(l).costs) ?? open);
      const lap = familyLap(lapCtx, {
        rooms, anchor: beside, who: { level: open, driftFit: { free: driftsOf(rooms) }, ...(door ? gateKit : {}) }, reach: wayTreeAt(door)(open).costs, door,
        budget: OWN_LAP_NEAR, spread: { range: { min: level }, mid: level, rarely: [] }, kind: "family", of: live(rooms).length, area, opens: floor,
        own: new Set([si]), labels: new Map(), lairs: new Map(),
      });
      if (lap) laps.push(lap);
    }
    // The shortest; then the neighbour that makes nothing, or fewer kinds; then the map's order (the sort is stable).
    return laps.sort((a, b) => a.steps.length - b.steps.length || a.monsters.length - b.monsters.length)[0] ?? null;
  };
  for (const [placeIndex, place] of places.entries()) {
    ctx.onPlace?.(placeIndex, places.length);
    // A place's own rooms only: a spawn group the area shares with a far place keeps its rooms here apart (`areaPlaces`).
    const { name: area, sets, rooms: roomsOf } = place;
    const made: LoopEntry[] = [];
    /** Rooms the group loops reach only through a gate (`gateTreeAt`): the Whole Area's level is set by the rest. */
    const behindGates = new Set<string>();
    const ids = new Set<string>();
    const idFor = (base: string) => {
      let id = base, n = 2;
      while (ids.has(id)) id = `${base}-${n++}`;
      ids.add(id);
      return id;
    };
    const families = sets
      .map((si) => ({ si, spread: spreadOf(table, [si]), rooms: roomsOf.get(si)! }))
      .filter((f): f is typeof f & { spread: Spread } => f.spread !== null)
      .sort((a, b) => a.spread.range.min - b.spread.range.min || b.rooms.length - a.rooms.length || a.si - b.si);
    const labels = familyLabels(table, families.map((f) => f.si));
    // Small groups fold into the nearest family of the area (owner s579); one that suits none rides on the Complete loop only.
    const lairs = new Map<number, number>();
    for (const f of families) {
      const top = f.rooms.length < LAP_MIN_ROOMS && live(f.rooms).length > 0 ? lairTop(table, f.si) : null;
      if (top !== null) lairs.set(f.si, top);
    }
    const big = families.filter((f) => f.rooms.length >= LAP_MIN_ROOMS);
    const folded = new Map<number, number[]>();
    for (const [si, top] of lairs) {
      const host = nearestFamily(roomsOf.get(si)!, big.filter((f) => top - LAIR_TOP_GAP <= (f.spread.range.max ?? f.spread.range.min)), neighbours);
      if (host) folded.set(host.si, [...(folded.get(host.si) ?? []), si]);
    }
    const lairsOn = (sis: readonly number[] | undefined) => new Map((sis ?? []).map((si) => [si, lairs.get(si)!]));
    for (const f of families) {
      const extra = folded.get(f.si);
      if (!extra) continue;
      f.rooms = [...f.rooms, ...extra.flatMap((si) => roomsOf.get(si)!)];
      f.spread = spreadOf(table, [f.si, ...extra].filter((si) => live(roomsOf.get(si)!).length > 0), new Map([f.si, ...extra].map((si) => [si, live(roomsOf.get(si)!).length]))) ?? f.spread;
    }
    for (const f of families) {
      if (f.rooms.length < LAP_MIN_ROOMS || live(f.rooms).length === 0) continue;
      const way = wayIn(f.spread.range.min, f.rooms);
      if (way === null) continue;
      const { open, door } = way;
      // A group only the front door reaches (a key, an opener item) is walked carrying the gates' items too, as a gated lap is
      // (`SYS-platform-beta/nav-loop-lap-front-door-items`, main s788 under owner s760): Travel fetches the item on the way, so
      // the item gates inside the group (Earthen Catacombs' golden idol) don't leave their rooms off the lap.
      const who: Traveller = { level: open, driftFit: { free: driftsOf(f.rooms) }, ...(door ? gateKit : {}) };
      const reach = wayTreeAt(door)(open).costs;
      const rooms = f.rooms.filter((k) => reach.has(k));
      const label = labels.get(f.si)!;
      const floor = door ? open : floorAt(f.spread.range.min, f.rooms, open);
      // One lap over the group's whole reach (owner s758, `SYS-platform-beta/nav-family-parts-coverage`): no size split and no
      // parts cap. Rooms in places the walk can't join stay on the same lap: the tour walks between them.
      const own = new Set([f.si, ...(folded.get(f.si) ?? [])]);
      const askOf = { spread: f.spread, kind: "family" as const, of: withWayIn(live(f.rooms)), area, opens: floor, own, labels, lairs: lairsOn(folded.get(f.si)), budget: COMPLETE_BUDGET };
      // Only places of a lap's worth of rooms (`clusters`): a lone room the walk would detour to is left out, as before.
      const lapOf = (all: readonly string[], reach: ReadonlyMap<string, number>, door: Door, who: Traveller, start?: string, gated = false) => {
        const ask = { ...askOf, who, gated };
        const places = clusters(graph, new Set(all), who).filter((c) => c.length >= LAP_MIN_ROOMS);
        const rooms = places.flat();
        if (rooms.length < LAP_MIN_ROOMS) return null;
        // The lap starts at the group's nearest room; when a one-way stretch keeps a place off it, each place's nearest room is
        // tried as the start too, and the lap that walks the most rooms is kept (Building Rooftop's two sides behind its door).
        const nearestOf = (ks: readonly string[]) => [...ks].sort((a, b) => reach.get(a)! - reach.get(b)! || a.localeCompare(b))[0];
        const size = (l: LoopEntry | null) => groupRooms(l).length;
        const first = start !== undefined && rooms.includes(start) ? start : nearestOf(rooms);
        let best = familyLap(lapCtx, { ...ask, rooms, reach, door, anchor: first });
        const on = new Set(groupRooms(best));
        for (const place of places.filter((pl) => !pl.some((k) => on.has(k)))) {
          const anchor = nearestOf(place);
          if (anchor === first) continue;
          const lap = familyLap(lapCtx, { ...ask, rooms, reach, door, anchor });
          if (size(lap) > size(best)) best = lap;
        }
        return size(best) >= LAP_MIN_ROOMS ? best : null;
      };
      // Rooms behind a gate an errand opens or a jump crosses (`SYS-platform-beta/nav-family-parts-coverage`, owner s571/s760:
      // "a gated way in is not a reason to split a loop") join the same lap: it is toured as one carrying the gates' items and
      // starts behind the gate, so the approach runs Travel's errands (fetch, buy, levers) and the lap's key buy covers a
      // one-use item. The card names the gate (`doorWords`).
      const gated = door ? [] : (() => { const g = gateTreeAt(open).costs; return f.rooms.filter((k) => !reach.has(k) && g.has(k)); })();
      const gateReach = gated.length ? gateTreeAt(open).costs : reach;
      for (const k of gated) behindGates.add(k);
      const start = gated.length ? [...gated].sort((a, b) => gateReach.get(a)! - gateReach.get(b)! || a.localeCompare(b))[0] : undefined;
      const through = gated.length ? lapOf([...rooms, ...gated], gateReach, true, { ...who, ...gateKit }, start, true) : null;
      const openLap = lapOf(rooms, reach, door, who);
      const main = through ?? openLap;
      if (through && openLap) through.why!.family!.openSide = openLap;
      if (main) {
        main.id = idFor(`family:${slug(area)}:${slug(label)}`);
        main.name = `${area}: ${label}`;
        made.push(main);
      }
    }
    // The Complete loop: every group of the area, when it has two or more (with one, its family loop is the whole of it), and
    // unless it is the same rooms as one of the family loops (the arena: one family with its cave bear lair folded in). Only
    // a lair that suits a family lifts it: one too strong for all of them (the Sewer Tunnel's shifty dwarf, L29) stays a
    // "rarely" name until loops carry monster rules (`SYS-platform-beta/nav-loop-monster-rules`).
    if (families.length >= 2) {
      const per = new Map(families.map((f) => [f.si, live(roomsOf.get(f.si)!).length]));
      const spread = spreadOf(table, families.map((f) => f.si).filter((si) => per.get(si)! > 0), per);
      const every = families.flatMap((f) => roomsOf.get(f.si)!);
      // It walks at the level that reaches every room the area's own loops walk (owner s722 pick (b)), so it never leaves out a
      // group whose way in is level-gated above the area's floor (the Redstone Tunnel's level-40 way): that gate is its floor
      // unless the front door opens lower (P13), and the level then reflects the hardest group it walks. Rooms its lap cannot
      // come back from without an item (a key, a rope and grapple) stay out as before: no level opens those.
      const walked = [...new Set(made.flatMap((m) => groupRooms(m)))].filter((k) => !behindGates.has(k));
      const way = spread ? wayIn(spread.range.min, every) : null;
      const at = (l: number) => wayTreeAt(way?.door ?? false)(l).costs;
      const first = way?.open ?? null;
      const open = first === null ? null : walked.length ? coversAt(first, walked, at) ?? first : first;
      if (spread && way && open !== null && first !== null) {
        const walkReach = at(open);
        // Rooms behind a gate an errand opens join the Whole Area too (owner s760), as on the group loops.
        const gate = way.door ? null : gateTreeAt(open).costs;
        const gated = gate ? every.filter((k) => !walkReach.has(k) && gate.has(k)) : [];
        const reach = gated.length ? gate! : walkReach;
        const all = every.filter((k) => reach.has(k));
        const start = gated.length ? [...gated].sort((a, b) => reach.get(a)! - reach.get(b)! || a.localeCompare(b))[0] : undefined;
        const door = way.door || open === first ? null : coversAt(spread.range.min, walked, (l) => doorTreeAt(l).costs) ?? open;
        const floor = way.door ? open : Math.max(floorAt(spread.range.min, every, first), door === null ? 0 : Math.min(open, door));
        const lapAt = (anchor: string | undefined) => familyLap(lapCtx, { rooms: all, ...(anchor ? { anchor } : {}), who: { level: open, driftFit: { free: driftsOf(all) }, ...(gated.length || way.door ? gateKit : {}) }, reach, door: gated.length ? true : way.door, gated: gated.length > 0, budget: COMPLETE_BUDGET, spread, kind: "complete", of: withWayIn(live(every)), area, opens: floor, own: new Set(families.map((f) => f.si)), labels, lairs: lairsOn([...folded.values()].flat()) });
        // Each place behind the gates is tried as the start (its nearest room), the lap walking the most rooms kept, as a
        // group's `lapOf` does: a lever's pocket nearest the door can be a start that reaches only itself (Black Fortress).
        const gWho = { level: open, driftFit: { free: driftsOf(all) }, ...gateKit };
        const starts = gated.length
          ? clusters(graph, new Set(gated), gWho).map((c) => [...c].sort((a, b) => reach.get(a)! - reach.get(b)! || a.localeCompare(b))[0]).sort((a, b) => reach.get(a)! - reach.get(b)! || a.localeCompare(b))
          : [start];
        let through: LoopEntry | null = null;
        for (const at of starts) {
          const l = lapAt(at);
          if (groupRooms(l).length > groupRooms(through).length) through = l;
        }
        const big = (l: LoopEntry | null): l is LoopEntry => !!l && groupRooms(l).length >= LAP_MIN_ROOMS;
        // Its open side (owner s761 "Fall back to open loop"): the Whole Area as walked without the gate. When the gated lap
        // is too small to be one (Black Fortress: its start behind a lever reaches two rooms), the open side is the loop, as
        // a group loop's is (`through ?? openLap`).
        const walkAll = gated.length ? every.filter((k) => walkReach.has(k)) : [];
        const openLap = gated.length ? familyLap(lapCtx, { rooms: walkAll, who: { level: open, driftFit: { free: driftsOf(walkAll) }, ...(way.door ? gateKit : {}) }, reach: walkReach, door: way.door, budget: COMPLETE_BUDGET, spread, kind: "complete", of: withWayIn(live(every)), area, opens: floor, own: new Set(families.map((f) => f.si)), labels, lairs: lairsOn([...folded.values()].flat()) }) : null;
        const lap = big(through) ? through : big(openLap) ? openLap : null;
        const on = [...groupRooms(lap)].sort().join(" ");
        if (lap && !made.some((m) => [...groupRooms(m)].sort().join(" ") === on)) {
          lap.id = idFor(`family:${slug(area)}:complete`);
          lap.name = COMPLETE_NAME.area(area);
          if (lap === through && big(openLap)) lap.why!.family!.openSide = openLap;
          made.unshift(lap);
        }
      }
    }
    // Last, so every other loop keeps its id.
    for (const key of table.own ? [...roomsOf.values()].flat() : []) {
      if (table.own![key] === undefined || made.some((l) => l.steps.length <= OWN_LAP_NEAR && l.steps.some((s) => s.from === key))) continue;
      const lap = ownLap(key, area);
      if (!lap) continue;
      const name = table.monsters[table.own![key]].name;
      lap.id = idFor(`family:${slug(area)}:${slug(name)}`);
      lap.name = `${area}: ${name}`;
      made.push(lap);
    }
    out.push(...made);
  }
  ctx.onPlace?.(places.length, places.length);
  return out;
}

/**
 * The approach's reason (s577 problem 5): a group of this area by its name ("crosses this area's <monster> rooms, about L10"), another area by the area's ("crosses <area>, about L43"): a far group's monster names mean little.
 */
export function routeWords(route: NonNullable<FamilyWhy["route"]>, area: string): string {
  return route.area === area ? `The way there crosses this area's ${route.group} rooms, which are harder than this loop.` : `The way there crosses ${route.area}, which is harder than this loop.`;
}

/**
 * The back way's line (nav-route-note-keyless-way, owner s713 pick C): "Without a <item>, " + `routeWords`, lower-cased;
 * with no one item to name, "Without the right key or item, ...".
 */
export function backWords(back: NonNullable<FamilyWhy["backRoute"]>, area: string): string {
  const need = back.item ? `${/^[aeiou]/i.test(back.item) ? "an" : "a"} ${back.item}` : "the right key or item";
  const said = routeWords(back, area);
  return `Without ${need}, ${said[0].toLowerCase()}${said.slice(1)}`;
}

const sameSteps = (a: readonly { to: string }[], b: readonly { to: string }[]) => a.length === b.length && a.every((s, i) => s.to === b[i].to);

/** The items the front door's way asks for at its exits (the gates `frontDoorKit` carries for), in order, each once. */
function doorItems(graph: RoomGraph, steps: readonly { from: string; to: string }[]): string[] {
  const items: string[] = [];
  const add = (item: string | undefined) => { if (item && !items.includes(item)) items.push(item); };
  const needs = (list: readonly CommandNeed[] | undefined) => { for (const n of list ?? []) if (n.k === "carry" && n.has) add(n.item); };
  for (const st of steps) {
    const room = graph.rooms.get(st.from);
    const g = room ? movesOf(room).find((e) => e.destKey === st.to)?.gate : undefined;
    if (!g) continue;
    if (g.k === "key") add(g.item);
    if ((g.k === "door" || g.k === "locked") && g.key) add(g.key);
    if (g.k === "command") needs(g.needs);
    for (const o of [...(g.k === "door" ? g.lever ?? [] : []), ...(g.k === "hidden" ? g.open ?? [] : [])]) {
      add(o.item);
      needs(o.needs);
    }
  }
  return items;
}

/** What the front door's way asks on its steps the walk can't take (`walked`: the walk's reach): items, a lock to pick, a lever. */
function doorNeeds(graph: RoomGraph, steps: readonly { from: string; to: string }[], walked: ReadonlyMap<string, number>): FamilyWhy["door"] {
  // Every step into a room the walk can't reach, not only the first (main s789, nav-remote-openers-loops): past the first shut
  // exit the way may ask more (Volcano: the golden idol, then a rope and grapple and a polished key), and the card names all.
  const shut = steps.filter((st) => !walked.has(st.to));
  if (!shut.length) return undefined;
  const gateOf = (st: { from: string; to: string }) => {
    const room = graph.rooms.get(st.from);
    return room ? movesOf(room).find((e) => e.destKey === st.to)?.gate : undefined;
  };
  const pick = shut.some((st) => gateOf(st)?.k === "locked");
  const lever = shut.some((st) => {
    const g = gateOf(st);
    return (g?.k === "hidden" || g?.k === "door") && !!g.remote;
  });
  return { items: doorItems(graph, shut), pick, ...doorTests(graph, shut), ...(lever ? { lever: true as const } : {}) };
}

/** The quest steps and alignment tests on the front door's shut exits (`testTreeAt`): whether any, and the alignment all allow. */
function doorTests(graph: RoomGraph, steps: readonly { from: string; to: string }[]): { quest?: boolean; evil?: EvilBand } {
  let quest = false;
  let evil: [number, number] | undefined;
  const align = (min: number, max: number) => { evil = evil ? [Math.max(evil[0], min), Math.min(evil[1], max)] : [min, max]; };
  const needs = (list: readonly CommandNeed[] | undefined) => {
    for (const n of list ?? []) {
      if (n.k === "quest") quest = true;
      if (n.k === "alignment") align(n.min, n.max);
    }
  };
  for (const st of steps) {
    const room = graph.rooms.get(st.from);
    const g = room ? movesOf(room).find((e) => e.destKey === st.to)?.gate : undefined;
    if (!g) continue;
    if (g.k === "alignment") align(g.min, g.max);
    if (g.k === "command") needs(g.needs);
    for (const o of [...(g.k === "door" ? g.lever ?? [] : []), ...(g.k === "hidden" ? g.open ?? [] : [])]) needs(o.needs);
  }
  const ev = evil as [number, number] | undefined;
  return { ...(quest ? { quest } : {}), ...(ev && ev[0] <= ev[1] ? { evil: ev } : {}) };
}

/**
 * The card's line for a family only the front door gets to (nav-loop-locked-door-laps), in Travel's words for the same door
 * (`route.ts` judgeGate): "The way in is a locked door: picklock or <the key's name> opens it."
 */
export function doorWords(door: NonNullable<FamilyWhy["door"]>): string {
  const a = (item: string) => `${/^[aeiou]/i.test(item) ? "an" : "a"} ${item}`;
  const words = door.evil ? evilWords([door.evil]).reverse() : [];
  const tests = [
    ...(door.quest ? ["a quest step"] : []),
    ...(words.length ? [`${words.length > 1 ? `${words.slice(0, -1).join(", ")} or ${words[words.length - 1]}` : words[0]} alignment`] : []),
  ];
  const also = tests.length ? ` It also needs ${andList(tests)}.` : "";
  // A lever, switch or phrase in another room (nav-remote-openers-loops): Travel walks there and works it on the way.
  const lever = door.lever ? " Part of it opens from another room, and Travel goes there to open it." : "";
  if (door.pick) return `The way in is a locked door: ${door.items.length ? `picklock or ${door.items.length === 1 ? `the ${door.items[0]}` : andList(door.items.map(a))} opens it` : "picklock opens it"}.${also}${lever}`;
  if (door.items.length || tests.length) return `The way in needs ${andList([...tests, ...door.items.map(a)])}.${lever}`;
  if (door.lever) return "The way in opens from another room, and Travel goes there to open it.";
  return "The way in needs a stat high enough to pass it.";
}

/**
 * The summary's line for a lap through moving rooms: "Needs level 50+, carrying a raft, because a spell here shifts everyone else. Even then, fewer than 1 cast in 100 takes you to <room>."
 */
export function stayLine(stay: RoomStay, graph: RoomGraph): string {
  const words = stayWords(stay);
  let line = words ? `Needs ${words}, because a spell here moves other players.` : "";
  if (stay.rare && stay.rare.p > 0) {
    const names = [...new Set(stay.rare.lands.map((k) => graph.rooms.get(k)?.name ?? k))];
    const n = Math.round(stay.rare.p * 100);
    const often = n < 1 ? "fewer than 1 cast in 100 takes" : `${n} cast${n === 1 ? "" : "s"} in 100 take${n === 1 ? "s" : ""}`;
    line += `${line ? " Even then, " : ""}${often} you to ${names.length ? names.join(" or ") : "another room"}.`;
  }
  return line.charAt(0).toUpperCase() + line.slice(1);
}

/** One lap from the start's nearest of `rooms` through as many as the budget allows, as a catalogue loop. */
function familyLap(
  ctx: FamilyContext & { treeAt(level: number): RouteTreeFrom; doorTreeAt(level: number): RouteTreeFrom; testTreeAt(level: number): RouteTreeFrom; servicesAt(level: number, from: string): LoopService[] },
  ask: { rooms: readonly string[]; anchor?: string; who: Traveller; reach: ReadonlyMap<string, number>; door?: Door; gated?: boolean; budget: number; spread: Spread; kind: FamilyWhy["kind"]; of: number; area: string; opens: number; own: ReadonlySet<number>; labels: ReadonlyMap<number, string>; lairs: ReadonlyMap<number, number> },
): LoopEntry | null {
  const { graph, table } = ctx;
  const { who, reach, spread } = ask;
  const anchor = ask.anchor ?? [...ask.rooms].sort((a, b) => reach.get(a)! - reach.get(b)! || a.localeCompare(b))[0];
  if (anchor === undefined) return null;
  const full = tour(graph, anchor, ask.rooms, who, ask.budget);
  if (!full) return null;
  const member = new Set(ask.rooms);
  const grouped = [...new Set(lapRoomKeys(full.steps))].filter((k) => member.has(k));
  const fitting = grouped.filter((k) => table.rooms[k] !== undefined);
  // The lap is chosen by every room of its group it walks (`grouped`); it is walked through only the rooms that make monsters,
  // when that way is shorter and keeps every one of them (SYS-platform-beta/loop-shorter-laps).
  const lap = shorterLap(graph, anchor, fitting, who, ask.budget, full);
  const tally = new Map<number, number>();
  for (const key of fitting) {
    const set = table.sets[table.rooms[key] ?? -1];
    if (set) for (const i of set.m) tally.set(i, (tally.get(i) ?? 0) + 1);
  }
  const byName = new Map<string, { name: string; level: number | null; rooms: number }>();
  for (const [i, n] of tally) {
    const name = table.monsters[i].name, level = monsterLevel(table, i), had = byName.get(name);
    byName.set(name, had ? { name, level: had.level === null ? level : level === null ? had.level : Math.max(had.level, level), rooms: Math.max(had.rooms, n) } : { name, level, rooms: n });
  }
  const monsters = [...byName.values()].sort((a, b) => b.rooms - a.rooms || a.name.localeCompare(b.name));

  // The level: the family's range, then held to any level gate fencing a lap room (the Newhaven Arena turns away level 4 and
  // up). A harder approach is a route note, never a raise (owner s677, P12; reverses s574 decision 2's max rule).
  let level: LoopLevel = { ...spread.range };
  // A level-gated way in (`opensAt`) is the first raise: no one below it can get there.
  const opens = ask.opens > level.min ? ask.opens : undefined;
  if (opens !== undefined) level = { min: opens, max: Math.max(opens, level.max ?? level.min) };
  // A folded lair on the lap above the family's range lifts the floor to its monster's level less LAIR_TOP_GAP, held to the
  // top (owner s468, s579). A lair inside the range is already in the family's level.
  let lair: FamilyWhy["lair"];
  for (const key of fitting) {
    const top = ask.lairs.get(table.rooms[key] ?? -1);
    if (top === undefined || top <= (spread.range.max ?? spread.range.min) || (lair && lair.level >= top)) continue;
    const strongest = table.sets[table.rooms[key]].m.find((i) => monsterLevel(table, i) === top)!;
    lair = { name: table.monsters[strongest].name, level: top, from: Math.min(top - LAIR_TOP_GAP, level.max ?? level.min) };
  }
  if (lair && lair.from > level.min) level = { min: lair.from, max: Math.max(lair.from, level.max ?? level.min) };
  else lair = undefined;
  /** The hardest group a way crosses above the loop's floor. */
  const harderOn = (steps: readonly { to: string }[]): FamilyWhy["route"] => {
    let found: FamilyWhy["route"];
    let mid = -Infinity;
    for (const s of steps) {
      const si = table.rooms[s.to];
      // The loop's own groups are never the harder way (nav-route-note-own-group): another part's rooms of the same family.
      if (si === undefined || member.has(s.to) || ask.own.has(si) || calmSet(table, si)) continue;
      const crossed = spreadOf(table, [si]);
      if (crossed && crossed.mid > level.min && crossed.mid > mid) {
        mid = crossed.mid;
        found = { group: ask.labels.get(si) ?? familyLabel(table, si), area: table.areas[table.sets[si].a] ?? graph.rooms.get(s.to)?.name ?? s.to };
      }
    }
    return found;
  };
  // The approach the notes tell: the front door's at the floor (`frontDoorKit`), else the walk's own.
  const doorWay = (ask.door === "tests" ? ctx.testTreeAt : ctx.doorTreeAt)(ask.opens).routeTo(anchor);
  const walk = ctx.treeAt(who.level!).routeTo(anchor);
  const way = doorWay ?? walk;
  const route = way ? harderOn(way.steps) : undefined;
  // Only the front door gets there (`ask.door`): the gates on its way the walk can't pass, told on the card.
  const needs = ask.door && doorWay ? doorNeeds(graph, doorWay.steps, ctx.treeAt(who.level!).costs) : undefined;
  // A lap through a gate (`ask.gated`) whose only gate is a jump says nothing here: the run's jump ask speaks (`jumpText`, main s760).
  const door = needs && ask.gated && !needs.items.length && !needs.pick && !needs.quest && !needs.evil ? undefined : needs;
  // The back way (nav-route-note-keyless-way): one without the front door's need walks it; told when its harder group differs.
  let backRoute: FamilyWhy["backRoute"];
  if (doorWay && walk && !sameSteps(doorWay.steps, walk.steps)) {
    const harder = harderOn(walk.steps);
    if (harder && !(route && route.group === harder.group && route.area === harder.area)) {
      const items = doorItems(graph, doorWay.steps);
      backRoute = { ...harder, ...(items.length === 1 ? { item: items[0] } : {}) };
    }
  }
  // Moving rooms on the lap, and on an approach with no way round them (owner s581): only a character they leave put walks
  // it or gets there, so their level is the floor. The approach's are told apart: another way in may not need them.
  const lapRooms = new Set([...lapRoomKeys(lap.steps), ...lap.steps.map((s) => s.to)]);
  const stayOn = (rooms: Iterable<string>) => {
    const drifts = [...rooms].map((k) => graph.rooms.get(k)?.drift).filter((d) => d !== undefined);
    return drifts.length ? mergeStays(drifts.map((d) => d.stay)) : undefined;
  };
  const stay = stayOn(lapRooms);
  const wayAll = stayOn((way?.steps ?? []).map((s) => s.to).filter((k) => !lapRooms.has(k)));
  if (stay === null || wayAll === null) return null;
  // The approach's rare moves are the runner's re-plan: only its conditions are told.
  const wayStay = wayAll && (wayAll.level !== undefined || wayAll.carry || wayAll.evil) ? { ...wayAll, rare: undefined } : undefined;
  if (wayStay) delete wayStay.rare;
  for (const st of [stay, wayStay]) {
    if (st?.level !== undefined && st.level > level.min) level = { min: st.level, max: Math.max(st.level, level.max ?? level.min) };
  }
  for (const key of fitting) {
    const gate = table.gates?.[key];
    if (!gate) continue;
    const min = Math.max(level.min, gate.min), max = Math.min(level.max ?? level.min, gate.max ?? Infinity);
    level = min <= max ? { min, max } : { min: gate.min, ...(gate.max !== undefined ? { max: gate.max } : {}) };
  }
  if (level.max === level.min) level = { min: level.min };

  const services = ctx.servicesAt(who.level!, anchor);
  const near = servicesWords(servicesFor(services, {}));
  const supply = lapSupplyTotal(table, graph, lap.steps, fitting);
  const exp = lapEarns(table, graph, lap.steps, fitting, level.min);
  const fightsFrom = lapFightsFrom(table, graph, lap.steps, level.min);
  const frailFrom = lapFrailFrom(table, graph, lap.steps, level.min);
  const darkKeys = ctx.dark ? fitting.filter((k) => ctx.dark!.has(k)) : [];
  const dark = darkKeys.length;
  const darkest = darkestOf(darkKeys, ctx.darkLight);
  // Each group on the lap has its own boss by the s573 rule; the area's spread names one, so the others ride here
  // (`nav-loop-monster-rules`: Blackwood Forest's Whole Area passes six). A name here leaves the rare list.
  const bossNames = new Set(spread.boss ? [spread.boss.name] : []);
  const bosses: { name: string; level: number | null }[] = [];
  for (const si of [...new Set(fitting.map((k) => table.rooms[k]).filter((si): si is number => si !== undefined && !!table.sets[si]))].sort((a, b) => a - b)) {
    const b = bossOf(table, table.sets[si].m);
    if (b && !bossNames.has(b.name)) { bossNames.add(b.name); bosses.push(b); }
  }
  bosses.sort((a, b) => (b.level ?? -1) - (a.level ?? -1) || a.name.localeCompare(b.name));
  const rarely = spread.rarely.filter((r) => !bosses.some((b) => r.startsWith(`${b.name} L`)));
  const family: FamilyWhy = {
    kind: ask.kind, range: spread.range, rarely,
    ...(spread.boss ? { boss: spread.boss } : {}), ...(bosses.length ? { bosses } : {}), ...(route ? { route } : {}), ...(backRoute ? { backRoute } : {}), ...(opens !== undefined ? { opens } : {}), ...(door ? { door } : {}), ...(lair ? { lair } : {}),
    ...(stay && Object.keys(stay).length ? { stay } : {}),
    ...(wayStay ? { wayStay } : {}),
    rooms: { on: fitting.length, of: ask.of },
    ...(ask.gated && ask.anchor !== undefined && lap.steps[0]?.from === ask.anchor ? { behindGate: true as const } : {}),
  };
  const said = [
    lapSizeWords({ on: fitting.length, of: ask.of }, ask.kind, ask.area, lap.steps.length),
    near,
    `Most spawns are ${levelWords(spread.range)}.`,
    ...(rarely.length ? [`Rare spawns are ${andList(rarely)}.`] : []),
    ...(spread.boss ? [`The boss is ${bossWords(spread.boss)}.`] : []),
    ...(bosses.length ? [bossesWords(bosses, !!spread.boss)] : []),
    ...(opens !== undefined ? [`The way in is open from L${opens}.`] : []),
    ...(door ? [doorWords(door)] : []),
    ...(lair ? [`Its strongest monster, ${lair.name}, is about L${lair.level}, so the loop starts at L${lair.from}.`] : []),
    ...(route ? [routeWords(route, ask.area)] : []),
    ...(backRoute ? [backWords(backRoute, ask.area)] : []),
    ...(stay && Object.keys(stay).length ? [stayLine(stay, graph)] : []),
    ...(wayStay ? [`The way there needs ${stayWords(wayStay)}, because a spell on the way moves other players.`] : []),
  ];
  let summary = said.join(" ");
  const starved = supply !== undefined && supply < STARVED_SUPPLY;
  if (starved) summary += ` ${fewMonstersWords(supply)}`;
  const why: LoopWhy = {
    request: { min: level.min, max: level.max ?? level.min, area: ask.area, budget: ask.budget, within: fitting },
    calibration: table.calibration,
    summary,
    clusters: 1,
    monsters,
    gates: lapGatesWhy(graph, lap.steps),
    services,
    ...(dark > 0 ? { dark } : {}),
    ...(dark > 0 && darkest !== undefined ? { darkest } : {}),
    ...(supply !== undefined ? { supply } : {}),
    ...(exp !== undefined ? { exp } : {}),
    ...(fightsFrom !== undefined ? { fightsFrom } : {}),
    ...(frailFrom !== undefined ? { frailFrom } : {}),
    ...(starved ? { starved: {} } : {}),
    family,
  };
  const entry: LoopEntry = { id: "", name: "", file: "", area: ask.area, level, monsters: monsters.map((m) => m.name), steps: lap.steps, source: "starter", why };
  groupRoomsOf.set(entry, grouped);
  return entry;
}

/**
 * `full`, or a lap from `anchor` through `making` alone when it takes fewer steps and still passes every one of them: the rooms
 * that make nothing are crossed only where the way between two that do runs through them (SYS-platform-beta/loop-shorter-laps).
 */
export function shorterLap<L extends { steps: RouteStep[]; cost: number }>(
  graph: RoomGraph, anchor: string, making: readonly string[], who: Traveller, budget: number, full: L,
): L | { steps: RouteStep[]; cost: number } {
  if (making.length === 0) return full;
  const short = tour(graph, anchor, making, who, budget);
  if (!short || short.steps.length >= full.steps.length) return full;
  const passed = new Set([anchor, ...short.steps.map((s) => s.to)]);
  return making.every((k) => passed.has(k)) ? short : full;
}

/** The summary's first sentence: how many rooms the lap takes in, and its steps. */
function lapSizeWords(rooms: FamilyWhy["rooms"], kind: FamilyWhy["kind"], area: string, steps: number): string {
  const lap = `${rooms.on === 1 ? "makes" : "make"} a lap of ${plural(steps, "step")}.`;
  if (rooms.on === 1 && rooms.of === 1) return `1 room ${lap}`;
  return `${plural(rooms.on, "room")} of ${rooms.of} ${kind === "complete" ? `in ${area}` : "in the group"} ${lap}`;
}

/**
 * A family loop on a shorter lap (`nav/skipBoss.ts`): the same id, name and level with `steps`, and everything the card and the
 * runner read off the lap (fitting rooms, monsters, gates, supply, dark rooms, the summary's size) told for those steps.
 */
export function withLap(entry: LoopEntry, steps: LoopEntry["steps"], graph: RoomGraph, world: { spawnTable: SpawnTable; dark?: readonly string[]; darkLight?: Record<string, number>; startRoom?: string }): LoopEntry {
  const table = world.spawnTable, why = entry.why, family = why?.family;
  const on = new Set(lapRoomKeys(steps));
  const spawns = new Map<string, number>(); // monster name -> the lap's rooms it is listed in
  for (const key of on) for (const name of new Set((table.sets[table.rooms[key] ?? -1]?.m ?? []).map((i) => table.monsters[i].name))) spawns.set(name, (spawns.get(name) ?? 0) + 1);
  const was = { ...entry, steps, monsters: entry.monsters.filter((m) => spawns.has(m)) };
  if (!why || !family) return was;
  const within = (why.request.within ?? []).filter((k) => on.has(k));
  const rooms = { on: within.length, of: family.rooms.of };
  const supply = lapSupplyTotal(table, graph, steps, within);
  // A saved loop's `why` is stored unchecked (travelStore.ts `parseSavedLoop`), so it may name no level: then no estimate.
  const floor = entry.level?.min ?? (family.range as LoopLevel | undefined)?.min;
  const exp = floor === undefined ? undefined : lapEarns(table, graph, steps, within, floor);
  const fightsFrom = floor === undefined ? undefined : lapFightsFrom(table, graph, steps, floor);
  const frailFrom = floor === undefined ? undefined : lapFrailFrom(table, graph, steps, floor);
  const darkSet = world.dark ? new Set(world.dark) : null;
  const darkKeys = darkSet ? within.filter((k) => darkSet.has(k)) : [];
  const darkest = darkestOf(darkKeys, world.darkLight ? new Map(Object.entries(world.darkLight)) : undefined);
  const { dark: _dark, darkest: _darkest, supply: _supply, exp: _exp, fightsFrom: _fightsFrom, frailFrom: _frailFrom, rooms: _rooms, ...rest } = why;
  // A lap that started in a room left out may have lost its gate with it (the platinum key opened only the death minion's own
  // room): the new first room is then reached without the gate's items, and the card names no door.
  const { door, behindGate, ...open } = family;
  const shut = new Set(door?.items);
  const kit = door?.items.length && world.startRoom && steps[0].from !== entry.steps[0].from ? frontDoorKit(graph) : null;
  const ungated = !!kit && isRoute(planRoute(graph, world.startRoom!, steps[0].from, { ...kit, items: kit.items!.filter((i) => !shut.has(i)), ...(floor === undefined ? {} : { level: floor }), driftFit: {} }));
  const gate = ungated ? {} : { ...(door ? { door } : {}), ...(behindGate ? { behindGate } : {}) };
  const size = lapSizeWords(family.rooms, family.kind, entry.area, entry.steps.length);
  return {
    ...was,
    why: {
      ...rest,
      request: { ...why.request, within },
      monsters: why.monsters.filter((m) => spawns.has(m.name)).map((m) => ({ ...m, rooms: Math.min(m.rooms, spawns.get(m.name)!) })),
      gates: lapGatesWhy(graph, steps),
      summary: (ungated ? why.summary.replace(` ${doorWords(door!)}`, "") : why.summary).replace(size, lapSizeWords(rooms, family.kind, entry.area, steps.length)),
      ...(darkKeys.length ? { dark: darkKeys.length, ...(darkest !== undefined ? { darkest } : {}) } : {}),
      ...(supply !== undefined ? { supply } : {}),
      ...(exp !== undefined ? { exp } : {}),
      ...(fightsFrom !== undefined ? { fightsFrom } : {}),
      ...(frailFrom !== undefined ? { frailFrom } : {}),
      family: { ...open, ...gate, rooms },
    },
  };
}

/** The rooms a lap passes, in lap order (one per step: each step's start), repeats kept. */
export function lapRoomKeys(steps: readonly { from: string }[]): string[] {
  return steps.map((s) => s.from);
}

/**
 * A catalogue loop's "Why These Rooms" rows, built when the card opens (nav.json keeps only `request.within`, the fitting
 * rooms: s577, the rows were half of a 6.6 MB file). Each room once, in lap order: in the group, or on the way, with what
 * spawns there.
 */
export function lapWhyRooms(steps: readonly { from: string }[], within: readonly string[], graph: RoomGraph, table: SpawnTable): NonNullable<LoopWhy["rooms"]> {
  const fits = new Set(within);
  const seen = new Set<string>();
  const rooms: NonNullable<LoopWhy["rooms"]> = [];
  for (const key of lapRoomKeys(steps)) {
    if (seen.has(key)) continue;
    seen.add(key);
    const set = table.sets[table.rooms[key] ?? -1];
    const spawns = set ? [...new Set(set.m.map((i) => { const l = monsterLevel(table, i); return l === null ? table.monsters[i].name : `${table.monsters[i].name} L${l}`; }))].join(", ") : "";
    const fit = fits.has(key);
    rooms.push({ key, name: graph.rooms.get(key)?.name ?? key, fits: fit, why: fit ? `in the group: ${spawns}` : set ? `on the way: ${spawns}` : "on the way: nothing spawns" });
  }
  return rooms;
}
