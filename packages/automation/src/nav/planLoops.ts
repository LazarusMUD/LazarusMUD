import type { NavCatalog, SpawnTable } from "./catalog.js";
import type { RoomGraph } from "../model/stream/room-graph.js";
import type { Traveller } from "./route.js";
import { trainersFor, type Destination } from "./destinations.js";
import { isClass } from "./classId.js";
import { defaultBand, generateLoops, monsterLevel, type Generated, type GenerateRequest } from "./generate.js";
import { pocketGates } from "./loops.js";
import { planRoute, isRoute } from "./route.js";

/** The parts of the catalogue a plan reads, and no others: the planner worker keeps only these (`headless/worker.ts`). */
export type PlanCatalog = Pick<NavCatalog, "spawnTable" | "destinations" | "trainers" | "dark" | "darkLight">;

/** `catalog` cut to what a plan reads, so the rest (the loops above all) can be collected. */
export const planCatalog = ({ spawnTable, destinations, trainers, dark, darkLight }: NavCatalog): PlanCatalog => ({ spawnTable, destinations, trainers, dark, darkLight });

/**
 * Generates loops for a request from a room (`nav/generate.ts`): up to three, best first, or why none. The one place the
 * generate context is built, shared by the travel tab (`useTravel` `generate`) and the bots' planner worker
 * (`headless/planner.ts`, ADR-0029 decision 3). Banks and temples are the catalogue's; trainers are those that train
 * this character's next level, else any open to its class. `who` is `travellerOf(state)`: its class and level are the
 * state's when known. `avoid`: rooms no route or lap may use (bots only);
 * `reach`: the rooms a lap may start from and their distances, when the walk there may use more than the lap may.
 */
export function planLoops(req: GenerateRequest, catalog: PlanCatalog | null, graph: RoomGraph | null, here: string | null, who: Traveller, avoid?: ReadonlySet<string>, reach?: Map<string, number>): Generated[] | { why: string } {
  if (!catalog?.spawnTable) return { why: "This game data has no list of which monsters appear in which rooms. Rebuild the client with the game data in place." };
  if (!graph || graph.rooms.size === 0) return { why: "The map isn't loaded." };
  if (!here) return { why: "Look around first" };
  return generateLoops(inPocket(req, catalog.spawnTable.gates, graph, here, who), {
    graph, table: catalog.spawnTable, here, who, ...(avoid ? { avoid } : {}), ...(reach ? { reach } : {}),
    banks: roomsOf(catalog, "bank"), temples: roomsOf(catalog, "temple"), trainers: loopTrainers(catalog, who),
    serviceName: (r) => serviceNames(catalog).get(r),
    dark: new Set(catalog.dark ?? []),
    ...(catalog.darkLight ? { darkLight: new Map(Object.entries(catalog.darkLight)) } : {}),
  });
}

const roomsOf = (catalog: PlanCatalog, kind: Destination["kind"]) => catalog.destinations.filter((d) => d.kind === kind).flatMap((d) => d.rooms);

/** The trainer rooms a lap should be near: this class's next-level trainers, else any trainer open to the class. */
export function loopTrainers(catalog: PlanCatalog, who: Traveller): string[] {
  const known = !!who.className || who.classId !== undefined;
  const mine = known && who.level ? trainersFor(catalog.trainers ?? [], who, who.level) : [];
  if (mine.length) return mine;
  return catalog.destinations.filter((d) => d.kind === "trainer" && (!d.forClass || !known || isClass(who, d.forClassId, d.forClass))).flatMap((d) => d.rooms);
}

const names = new WeakMap<PlanCatalog, Map<string, string>>();
function serviceNames(catalog: PlanCatalog): Map<string, string> {
  let m = names.get(catalog);
  if (!m) names.set(catalog, (m = new Map(catalog.destinations.flatMap((d) => d.rooms.map((r) => [r, d.name] as const)))));
  return m;
}

/**
 * `GenerateRequest.pocket`: in a level-gated pocket whose gate lets `who`'s level in, the band becomes the gate's, only
 * the pocket's spawn rooms (those the catalogue holds to the same gate) may go on the lap, and none with a monster over
 * `BOT_TOP_GAP` above `who`'s level. Anywhere else, or once the level is past the gate, the request plans as it is.
 */
/**
 * Bots play more carefully than the catalogue's own lair rule (`LAIR_TOP_GAP`, 4, nav/families.ts): owner s510, the arena's cave bear
 * (level 6) wrecks a level-2 priest or mage, so a bot waits for level 3 (`SYS-platform-beta/bots-l2-cave-bear-deaths`).
 * Only bots plan with `pocket`.
 */
export const BOT_TOP_GAP = 3;

export function inPocket(req: GenerateRequest, gates: Record<string, { min: number; max?: number }> | undefined, graph: RoomGraph, here: string, who: Traveller): GenerateRequest {
  if (!req.pocket) return req;
  const { pocket: _, ...rest } = req;
  const gate = pocketGates(graph, [here]).get(here);
  const level = who.level ?? 0;
  if (!gate || gate.max === undefined || level < gate.min || level > gate.max) return rest;
  const within = Object.entries(gates ?? {}).filter(([, g]) => g.min === gate.min && g.max === gate.max).map(([k]) => k).sort();
  return within.length > 0 ? { ...rest, min: gate.min, max: gate.max, within, top: rest.top ?? level + BOT_TOP_GAP } : rest;
}

/**
 * Where a bot under the start-pocket level stands against the level-gated pocket it plays in (`inPocket`'s gate test):
 * "in" it, a safe way back (`goal` is the nearest pocket spawn room the character's level may enter, `steps` the route
 * length, none of `avoid`'s rooms on it), or `why` there is none (SYS-platform-beta/bots-under-4-outside-pocket, owner
 * 2026-11-21). `avoid` is the run's hard rooms (`hardRooms` at the pocket's blow cap).
 *
 * A pocket room counts (as a goal, and for "in") only where the bot may hunt: no monster over `BOT_TOP_GAP` above its
 * level (`inPocket`'s `top`) and not one of `avoid`'s rooms. Any open gate once counted, so the Crypt's lower level (gated
 * 1-10, every monster over a level-1-3 bot's top) held it: the walk back from town went there (19 steps, the Newhaven
 * arena 26), then every plan refused "No room spawns monsters for levels 1-10" (SYS-platform-beta/load-planner-start-band-no-spawns,
 * s552 gates 7 and 10).
 *
 * A world with no level-gated pocket anywhere (no gate with a top level, e.g. the editor's example world) has nothing to
 * walk back to: the bot is "in" and plans as usual. Where pockets exist but none is open to its level, the refusal stands
 * (SYS-platform-beta/editor-example-world-bots, main s687).
 */
export type PocketReturn = "in" | { goal: string; steps: number } | { why: string };

/** Whether the world has a level-gated pocket: a gate with a top level (`pocketReturn`, `botStartBand`). */
export const hasLevelPocket = (table: Pick<SpawnTable, "gates"> | undefined): boolean => Object.values(table?.gates ?? {}).some((g) => g.max !== undefined);

/**
 * The band a bot's planned pick asks. An under-4 bot (`returnToPocket`) on a world whose spawn table has no level-gated pocket
 * asks an over-4 bot's band (`defaultBand`), not levels 1 to its own: with no pocket there is nothing to stay in, and the
 * low band held no lap on the editor's example world (SYS-platform-beta/editor-example-world-bots, main s687). Anywhere
 * else the pick's own band, or `defaultBand`. The seeder's probe (engine plannerSeed.ts) and the runner (HeadlessClient) both ask this.
 */
export function botStartBand(pick: { band?: { min: number; max: number }; returnToPocket?: boolean }, level: number, table: Pick<SpawnTable, "gates"> | undefined): { min: number; max: number } {
  if (pick.returnToPocket && table && !hasLevelPocket(table)) return defaultBand(level);
  return pick.band ?? defaultBand(level);
}

/**
 * How many rooms of the level-gated pockets make monsters a character of `level` may hunt (`pocketReturn`'s test, no blow cap): 3 in
 * Newhaven at level 3; a room of shopkeepers alone (level 0) is none. Null in a world with no such pocket: it hunts anywhere (SYS-platform-beta/bots-arena-attack-stall).
 */
export function pocketHuntRooms(table: Pick<SpawnTable, "gates" | "rooms" | "sets" | "monsters" | "calibration"> | undefined, level: number): number | null {
  if (!table || !hasLevelPocket(table)) return null;
  return Object.entries(table.gates ?? {}).filter(([k, g]) => {
    const set = table.sets[table.rooms[k]];
    if (g.max === undefined || level < g.min || level > g.max || !set) return false;
    const hardest = Math.max(0, ...set.m.map((i) => monsterLevel(table as SpawnTable, i) ?? 0));
    return hardest > 0 && hardest <= level + BOT_TOP_GAP;
  }).length;
}

export function pocketReturn(table: Pick<SpawnTable, "gates" | "rooms" | "sets" | "monsters" | "calibration"> | undefined, graph: RoomGraph, here: string, who: Traveller, avoid: ReadonlySet<string>): PocketReturn {
  const level = who.level ?? 0;
  const gates = table?.gates ?? {};
  if (!hasLevelPocket(table)) return "in";
  const top = level + BOT_TOP_GAP;
  const open = (g: { min: number; max?: number } | undefined) => !!g && g.max !== undefined && level >= g.min && level <= g.max;
  const huntable = (k: string) => {
    const set = table?.sets[table.rooms[k]];
    return !avoid.has(k) && !!set && !set.m.some((i) => (monsterLevel(table as SpawnTable, i) ?? 0) > top);
  };
  const spawn = Object.entries(gates).filter(([k, g]) => open(g) && graph.rooms.has(k)).map(([k]) => k).sort();
  const held = pocketGates(graph, spawn);
  const goals = spawn.filter((k) => open(held.get(k)) && huntable(k));
  const mine = pocketGates(graph, [here]).get(here);
  if (open(mine) && goals.some((k) => gates[k].min === mine!.min && gates[k].max === mine!.max)) return "in";
  if (goals.length === 0) return { why: "no pocket for this level in the map" };
  const route = planRoute(graph, here, goals, who, { avoid: new Set(avoid) });
  return isRoute(route) ? { goal: route.to, steps: route.steps.length } : { why: `no safe way back to the start pocket (${route.why})` };
}
