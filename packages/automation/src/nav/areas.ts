/**
 * Area names for every room (`SYS-platform-beta/nav-areas`, spec `mmud/docs/systems/client-navigation.md`
 * §3.1). Our rooms carry no area field, and map 1 is far more than Silvermere, so the travel overlay's
 * grouping and search need one worked out at build time from the operator's BYO data.
 *
 * Method, in order of trust:
 * 1. **Map screens** (`maps.json`): a town map's title ("S i l v e r m e r e") names the rooms on its
 *    street labels ("Oak Street", "Crown St."). Street rooms are otherwise unnamed town fabric.
 * 2. **Anchors**: rooms the caller already knows the area of (the old path corpus's `[CODE:Area:Room]`
 *    lines, once the importer has tied them to our rooms).
 * 3. **Room names**: a run of 15+ joined rooms sharing a name or comma prefix is a region (a hills area of 931 rooms, a forest cave-mouth prefix). Street-like names are never a region by themselves:
 *    a town's street (room 1/36) is part of that town, not a place to travel to (unless no town claims the street).
 *
 * Towns spread first, through their streets and at most two rooms off them (shops, the bank, the gates),
 * so the streets round Town Square are Silvermere rather than whichever forest is nearest. Then every
 * region spreads at once, breadth-first along each level (up and down usually lead somewhere else), then
 * through up and down, so each unnamed room joins the nearest area and the spread stops where another
 * area's rooms begin. A pocket no area reaches (a dungeon behind a portal) takes its commonest name
 * prefix, and its rooms are listed as unplaced.
 *
 * A room the spread gave away by distance goes back to the area whose monsters it spawns
 * (`SYS-platform-beta/nav-area-spawn-set`, owner s757): when its spawn set is not its area's commonest one but is the
 * commonest one of an area it joins, it moves there, and so on through the next rooms of that set. Labyrinth Passage's
 * The crystal corridors (room 1/2118) and caverns roll the Labyrinth's monsters but lie nearer The Silver River.
 */

import type { EngineRoom } from "../model/stream/rooms-layout.js";

/** The fields of a `maps.json` entry this reads: the ANSI map screen file and its text. */
export interface EngineMap {
  name: string;
  content: string;
}

/** A room whose area is already known (a resolved room-database line of the old path corpus). */
export interface AreaAnchor {
  map: number;
  room: number;
  area: string;
}

export interface AreaResult {
  /** `map:room` → area name, for every room. */
  areas: Map<string, string>;
  /** Rooms no area reached: their area is their own name (`map:room`). */
  unplaced: string[];
  /**
   * The towns: areas named by a map screen with streets ("Silvermere"), or by an anchor. Starter loops leave them out
   * (`SYS-platform-beta/nav-starter-town-loop`, owner s469: a town is not a place to farm).
   */
  towns: Set<string>;
}

/**
 * A run of this many joined rooms sharing a name or prefix is a region (the desert from room 12/136). Smaller
 * runs (a shop's two rooms, a guild hall) belong to the area around them, as players think of them.
 */
// cap: measured s807 sweep (mmud/docs/unsourced-rules.md "Measured s807"): 10-12 split banks off their towns, 20-25 drop Main Road, Dark Alley
export const REGION_MIN_ROOMS = 15;

/**
 * A smaller run is still a place when its rooms are many different parts of it (the village round room 1/2140:
 * 14 rooms, 10 parts). A shop's or a guild's few rooms are not (`client-area-label-names`, owner
 * s474).
 */
// cap: measured s807 sweep (mmud/docs/unsourced-rules.md "Measured s807"): 6-8 add only Town Hall, 12-15 drop Black House, Newhaven
export const PLACE_MIN_ROOMS = 10;
// cap: measured s807 sweep (mmud/docs/unsourced-rules.md "Measured s807"): 4-5 split Blue Tower off Darkwood Forest, 8 drops Black House
export const PLACE_MIN_PARTS = 6;

/** How many exits a lone room may be from a region of its own name and still belong to it. */
const NAMESAKE_REACH = 3;

/** Town fabric: streets, alleys and crossings belong to whatever town they're in. */
const FABRIC = /\b(street|st\.|alley|alleyway|avenue|lane|plaza)\b|^(intersection|corner) of\b/i;

/** Exit types no one walks through (`rooms-layout.ts` SKIP_EXIT_TYPES: 0xc blocked). */
const NO_SPREAD = new Set([12]);

/** Engine exit direction indexes for Up and Down (`rooms-layout.ts` DIRECTIONS). */
const UP = 8;
const DOWN = 9;

const key = (map: number, room: number) => `${map}:${room}`;

/** The part of a room name before the comma, or the whole name. */
export function namePrefix(name: string): string {
  const comma = name.indexOf(",");
  return (comma < 0 ? name : name.slice(0, comma)).trim();
}

export function isFabric(name: string): boolean {
  return FABRIC.test(namePrefix(name));
}

/**
 * A map screen's title and street names. Titles and labels are letter-spaced on the screen
 * ("S i l v e r m e r e", "R i v e r   S t r e e t"); street names are also written plain ("Oak Street",
 * "Temple St."). The title is the first spaced word run.
 */
export function readMapScreen(content: string): { title: string | null; streets: string[] } {
  // eslint-disable-next-line no-control-regex
  const text = content.replace(/\x1b\[[0-9;]*[A-Za-z]/g, " ").replace(/[^\x20-\x7e\n]/g, " ");
  const unspace = (s: string) => s.split(/ {2,}/).map((w) => w.replace(/ /g, "")).join(" ");
  const spaced = [...text.matchAll(/\b(?:[A-Za-z] ){2,}[A-Za-z](?:(?: {3})(?:[A-Za-z] )+[A-Za-z])*/g)].map((m) => unspace(m[0]));
  const title = spaced.find((s) => !/\bstreet\b/i.test(s)) ?? null;
  const streets = new Set<string>();
  for (const s of spaced) {
    const m = s.match(/^(.*?)\s*Street$/i);
    if (m) streets.add(m[1].toLowerCase());
  }
  for (const m of text.matchAll(/\b([A-Z][a-z]+) (?:Street|St\.)/g)) streets.add(m[1].toLowerCase());
  // Labels written down the screen ("W", "e", "s", "t", "w", "a", "l", "l" in one column): every vertical
  // run of 3+ letters is a candidate; the caller keeps only those a room is named after.
  const rows = text.split("\n");
  const width = Math.max(0, ...rows.map((r) => r.length));
  for (let x = 0; x < width; x++) {
    let word = "";
    for (const row of [...rows, ""]) {
      const c = row[x] ?? " ";
      if (/[A-Za-z]/.test(c)) word += c;
      else {
        if (word.length >= 3) streets.add(word.toLowerCase());
        word = "";
      }
    }
  }
  return { title, streets: [...streets] };
}

/** The street a fabric room is on or at (a crossroads room, such as 1/58, gives both streets' short words). */
function streetsOf(name: string): string[] {
  return [...name.matchAll(/\b([A-Za-z]+) (?:Street|St\.)/g)].map((m) => m[1].toLowerCase());
}

/**
 * The run sizes that make a region: `REGION_MIN_ROOMS` rooms, or `PLACE_MIN_ROOMS` rooms in `PLACE_MIN_PARTS` parts. A small
 * custom world has no run that long (the 30-room example world's mine has nine rooms), so when no room is placed under those
 * numbers `assignAreas` tries again with `smallWorldRegion(rooms)`: a tenth of the world, at least `SMALL_WORLD_MIN_ROOMS`
 * (`SYS-platform-beta/editor-example-world-areas`). A world that already has areas is never read this way.
 */
interface RunLimits {
  region: number;
  place: number;
  parts: number;
}
// cap: measured s807 sweep on worlds/example (mmud/docs/unsourced-rules.md "Measured s807"): 4-5 merge its places; the shipped map never reaches it
export const SMALL_WORLD_MIN_ROOMS = 3;
export function smallWorldRegion(roomCount: number): number {
  return Math.min(REGION_MIN_ROOMS, Math.max(SMALL_WORLD_MIN_ROOMS, Math.round(roomCount / 10)));
}

export function assignAreas(
  rooms: readonly EngineRoom[],
  maps: readonly EngineMap[] = [],
  anchors: readonly AreaAnchor[] = [],
): AreaResult {
  const first = assignAreasBy(rooms, maps, anchors, { region: REGION_MIN_ROOMS, place: PLACE_MIN_ROOMS, parts: PLACE_MIN_PARTS });
  if (rooms.length === 0 || first.unplaced.length < rooms.length) return first;
  const region = smallWorldRegion(rooms.length);
  if (region >= REGION_MIN_ROOMS) return first;
  const small = assignAreasBy(rooms, maps, anchors, { region, place: region, parts: 2 });
  return small.unplaced.length < rooms.length ? small : first;
}

function assignAreasBy(
  rooms: readonly EngineRoom[],
  maps: readonly EngineMap[],
  anchors: readonly AreaAnchor[],
  limits: RunLimits,
): AreaResult {
  const byKey = new Map(rooms.map((r) => [key(r.mapNumber, r.roomNumber), r]));
  const links = new Map<string, string[]>();
  /** Compass exits only: up and down usually lead somewhere else (a sewer under the street, a tower). */
  const level = new Map<string, string[]>();
  const link = (into: Map<string, string[]>, a: string, b: string) => {
    const list = into.get(a);
    if (list) list.push(b);
    else into.set(a, [b]);
  };
  for (const r of rooms) {
    const from = key(r.mapNumber, r.roomNumber);
    for (const e of r.exits) {
      if (NO_SPREAD.has(e.type) || e.destination.map !== r.mapNumber) continue;
      const to = key(r.mapNumber, e.destination.x);
      if (to === from || !byKey.has(to)) continue;
      link(links, from, to);
      link(links, to, from);
      if (e.direction !== UP && e.direction !== DOWN) {
        link(level, from, to);
        link(level, to, from);
      }
    }
  }

  // Region names: a run of rooms joined by exits with one name or prefix (a hills area of 931 rooms,
  // a slum street and its bend, room 1/1079). Counted per connected run, so the eight separate "Town Gates"
  // rooms of different towns don't make a region.
  const runSize = new Map<string, number>();
  const runParts = new Map<string, number>();
  for (const r of rooms) {
    const start = key(r.mapNumber, r.roomNumber);
    if (runSize.has(start)) continue;
    const prefix = namePrefix(r.name).toLowerCase();
    const run = [start];
    const seen = new Set(run);
    for (let i = 0; i < run.length; i++) {
      for (const next of links.get(run[i]) ?? []) {
        if (seen.has(next) || namePrefix(byKey.get(next)!.name).toLowerCase() !== prefix) continue;
        seen.add(next);
        run.push(next);
      }
    }
    const parts = new Set(run.map((k) => byKey.get(k)!.name.slice(namePrefix(byKey.get(k)!.name).length).trim().toLowerCase()));
    for (const k of run) {
      runSize.set(k, run.length);
      runParts.set(k, parts.size);
    }
  }
  const repeated = (r: EngineRoom) => {
    const k = key(r.mapNumber, r.roomNumber);
    const n = runSize.get(k)!;
    return n >= limits.region || (n >= limits.place && runParts.get(k)! >= limits.parts);
  };
  // A lone room named after a region a few exits away belongs to it (relabelled last, so it moves no other room):
  // The Dungeon's entrance (room 1/2152) sits between the Newhaven Arena and the Small Cavern, two rooms from the Dungeon's mineshaft. Not
  // a room far from its namesake (a town's "Temple, X").
  const nearRegion = (r: EngineRoom): boolean => {
    const prefix = namePrefix(r.name).toLowerCase();
    let ring = [key(r.mapNumber, r.roomNumber)];
    const seen = new Set(ring);
    for (let d = 0; d < NAMESAKE_REACH; d++) {
      const next: string[] = [];
      for (const k of ring) {
        for (const n of links.get(k) ?? []) {
          if (seen.has(n)) continue;
          seen.add(n);
          const o = byKey.get(n)!;
          if (repeated(o) && namePrefix(o.name).toLowerCase() === prefix) return true;
          next.push(n);
        }
      }
      ring = next;
    }
    return false;
  };
  const regionOf = (r: EngineRoom): string | null => {
    if (isFabric(r.name) || !repeated(r)) return null;
    return namePrefix(r.name);
  };

  const areas = new Map<string, string>();
  // Pass 1, towns: map-screen streets and anchors, spreading through fabric and one-off rooms only.
  const towns: string[] = [];
  const claim = (k: string, area: string, list: string[]) => {
    if (areas.has(k)) return;
    areas.set(k, area);
    list.push(k);
  };
  for (const a of anchors) if (byKey.has(key(a.map, a.room))) claim(key(a.map, a.room), a.area, towns);
  // A town spreads through its fabric and one-off rooms, but not along a long street its screen doesn't
  // name: "Slum Street" (150 rooms) leads out of Silvermere's map into the Slums.
  const ownStreets = new Map<string, Set<string>>();
  for (const m of maps) {
    const { title, streets } = readMapScreen(m.content);
    if (!title || streets.length === 0) continue;
    // Only words a room is actually named after ("Westwall" for the street at room 1/36), not stray letter runs.
    const named = new Set(rooms.filter((r) => isFabric(r.name)).flatMap((r) => streetsOf(r.name)));
    const want = new Set(streets.filter((s) => named.has(s)));
    ownStreets.set(title, want);
    for (const r of rooms) {
      if (r.ansiMap?.toLowerCase() !== m.name.toLowerCase() || !isFabric(r.name)) continue;
      if (streetsOf(r.name).some((s) => want.has(s))) claim(key(r.mapNumber, r.roomNumber), title, towns);
    }
  }
  spreadTown(towns, areas, level, (k, area) => {
    const r = byKey.get(k)!;
    if (regionOf(r) !== null) return null;
    if (!isFabric(r.name)) return "room";
    const own = ownStreets.get(area);
    const on = streetsOf(r.name);
    return !own || !repeated(r) || on.length === 0 || on.some((s) => own.has(s)) ? "street" : null;
  });

  // Pass 2, regions: every named room not yet claimed seeds its own region, and so does a long run of
  // one street name no town took ("Slum Street" without a Slums anchor); then all spread at once.
  const seeds: string[] = [];
  for (const r of rooms) {
    const k = key(r.mapNumber, r.roomNumber);
    const region = regionOf(r) ?? (isFabric(r.name) && repeated(r) ? namePrefix(r.name) : null);
    if (region) claim(k, region, seeds);
  }
  // Along each level first, then up and down for rooms reached no other way.
  spread([...towns, ...seeds], areas, level, () => true);
  spread([...areas.keys()], areas, links, () => true);
  bySpawnSet(rooms, areas, links, new Set([...towns, ...seeds]));
  for (const r of rooms) {
    const k = key(r.mapNumber, r.roomNumber);
    if (areas.has(k) && !isFabric(r.name) && !repeated(r) && areas.get(k) !== namePrefix(r.name) && nearRegion(r)) areas.set(k, namePrefix(r.name));
  }
  // Pockets no area reached (a dungeon behind a portal): each takes its commonest name prefix.
  const unplaced: string[] = [];
  for (const r of rooms) {
    const start = key(r.mapNumber, r.roomNumber);
    if (areas.has(start)) continue;
    const pocket = [start];
    const seen = new Set(pocket);
    for (let i = 0; i < pocket.length; i++) {
      for (const next of links.get(pocket[i]) ?? []) {
        if (seen.has(next) || areas.has(next)) continue;
        seen.add(next);
        pocket.push(next);
      }
    }
    const tally = new Map<string, number>();
    for (const k of pocket) {
      const prefix = namePrefix(byKey.get(k)!.name) || byKey.get(k)!.name;
      tally.set(prefix, (tally.get(prefix) ?? 0) + 1);
    }
    // Most rooms wins; a tie goes to the name seen first (the lowest room number).
    const name = [...tally].reduce((best, t) => (t[1] > best[1] ? t : best))[0];
    for (const k of pocket) {
      areas.set(k, name);
      unplaced.push(k);
    }
  }
  return { areas, unplaced, towns: new Set(towns.map((k) => areas.get(k)!)) };
}

/** A room's random spawn set (group and index range), or null for a room that spawns nothing at random. */
function spawnSet(r: EngineRoom): string | null {
  return r.maxIndex && r.monsterType !== undefined ? `${r.monsterType}:${r.minIndex ?? 0}:${r.maxIndex}` : null;
}

/**
 * The spawn-set pass: each area's commonest spawn set is its own. A room the distance spread placed (not a town's or a named
 * region's own room) whose set is not its area's own moves to a joined area whose own set it is, breadth-first, so a run
 * of such rooms follows its area in. A tie for an area's commonest set gives it none. A room named after its area stays, and so
 * does a room of a set its area rolls in a region's worth of rooms (the set is the area's too).
 */
function bySpawnSet(rooms: readonly EngineRoom[], areas: Map<string, string>, links: Map<string, string[]>, named: ReadonlySet<string>): void {
  const byKey = new Map(rooms.map((r) => [key(r.mapNumber, r.roomNumber), r]));
  const tally = new Map<string, Map<string, number>>();
  const setOf = new Map<string, string>();
  for (const r of rooms) {
    const set = spawnSet(r);
    const k = key(r.mapNumber, r.roomNumber);
    const area = areas.get(k);
    if (!set || area === undefined) continue;
    setOf.set(k, set);
    const t = tally.get(area) ?? new Map<string, number>();
    t.set(set, (t.get(set) ?? 0) + 1);
    tally.set(area, t);
  }
  const own = new Map<string, string>();
  for (const [area, t] of tally) {
    const sorted = [...t].sort((a, b) => b[1] - a[1]);
    if (sorted.length === 1 || sorted[0][1] > sorted[1][1]) own.set(area, sorted[0][0]);
  }
  const queue = [...areas.keys()].filter((k) => setOf.has(k) && own.get(areas.get(k)!) === setOf.get(k));
  for (let i = 0; i < queue.length; i++) {
    const area = areas.get(queue[i])!;
    const set = own.get(area)!;
    for (const next of links.get(queue[i]) ?? []) {
      if (named.has(next) || setOf.get(next) !== set) continue;
      const was = areas.get(next);
      if (was === area || was === undefined || own.get(was) === set) continue;
      // Not a room named after its area (the tunnel at room 6/1407, off the main run), nor one of a set its area itself rolls widely.
      if (namePrefix(byKey.get(next)!.name) === was || (tally.get(was)!.get(set) ?? 0) >= REGION_MIN_ROOMS) continue;
      areas.set(next, area);
      queue.push(next);
    }
  }
}

/** Rooms a town may cross away from its streets: a shop's back room, not the road out of town. */
const TOWN_REACH = 2;

/**
 * The town spread: through streets freely, and at most `TOWN_REACH` rooms off them. `kind` says what a
 * room is to the town: a street, another room, or a region it must not enter (null).
 */
function spreadTown(
  seeds: readonly string[],
  areas: Map<string, string>,
  links: Map<string, string[]>,
  kind: (k: string, area: string) => "street" | "room" | null,
): void {
  const reach = new Map(seeds.map((k) => [k, TOWN_REACH]));
  const queue = [...seeds];
  for (let i = 0; i < queue.length; i++) {
    const area = areas.get(queue[i])!;
    const left = reach.get(queue[i])!;
    for (const next of links.get(queue[i]) ?? []) {
      if (areas.has(next)) continue;
      const k = kind(next, area);
      if (k === null || (k === "room" && left === 0)) continue;
      areas.set(next, area);
      reach.set(next, k === "street" ? TOWN_REACH : left - 1);
      queue.push(next);
    }
  }
}

/** A breadth-first spread from every seed at once into unclaimed rooms that `open` allows. */
function spread(
  seeds: readonly string[],
  areas: Map<string, string>,
  links: Map<string, string[]>,
  open: (k: string, area: string) => boolean,
): void {
  const queue = [...seeds];
  for (let i = 0; i < queue.length; i++) {
    const area = areas.get(queue[i])!;
    for (const next of links.get(queue[i]) ?? []) {
      if (areas.has(next) || !open(next, area)) continue;
      areas.set(next, area);
      queue.push(next);
    }
  }
}
