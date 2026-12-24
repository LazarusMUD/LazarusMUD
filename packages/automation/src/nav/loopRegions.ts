/**
 * The region in a catalogue loop's name (`SYS-platform-beta/nav-loop-region-names`, owner s475): "Sewer Tunnel
 * (Silvermere): ...", "Dungeon (Newhaven arena): giant rat, a thief and more". Rooms carry no region, so it is worked out from the
 * map, the same for every build:
 *
 * - A **region** is a town (a map screen with streets, `areas.ts` towns) or a **settlement**: an area with a bank or a temple
 *   (Newhaven, Khazarad, Arlysia). A landmark's many-part rooms ("Black House", "Rocky Path") are not one (tried s475: they
 *   took loops from Silvermere).
 * - A loop takes, in order: a region its own rooms cross into; the nearest region within `REGION_REACH` exits of its rooms;
 *   the nearest region within `REGION_REACH` exits of any room of its area's name (the deep sewer loop is Silvermere's
 *   because the sewer's top is); the nearest region within `REGION_FALLBACK_REACH` exits (owner: Main Road could be either,
 *   pick the closest). Ties: a town first, then by name. A loop in a region's own area, or farther out, has none.
 */
/** Exits from a loop's rooms (or its area's) within which a region names it. */
export const REGION_REACH = 3;
/** The last try's reach: the closest region, so a road just outside town still says which town. */
export const REGION_FALLBACK_REACH = 10;

interface RegionRoom {
  mapNumber: number;
  roomNumber: number;
  exits: readonly { destination: { map: number; x: number } }[];
}

interface RegionLoop {
  name: string;
  area?: string;
  steps: readonly { from: string; to: string }[];
}

const key = (m: number, r: number) => `${m}:${r}`;

/** The towns and settlements (above), by area name; `services` = the catalogue's destinations (`kind`, `map:room` rooms). */
export function regionNames(areas: ReadonlyMap<string, string>, towns: ReadonlySet<string>, services: readonly { kind: string; rooms: readonly string[] }[]): Set<string> {
  const out = new Set(towns);
  for (const d of services) {
    if (d.kind !== "bank" && d.kind !== "temple") continue;
    for (const r of d.rooms) {
      const a = areas.get(r);
      if (a) out.add(a);
    }
  }
  return out;
}

/** Names each catalogue loop's region in place (above). */
export function nameLoopRegions(loops: RegionLoop[], rooms: readonly RegionRoom[], areas: ReadonlyMap<string, string>, towns: ReadonlySet<string>, regions: ReadonlySet<string>): void {
  if (regions.size === 0) return;
  const links = new Map<string, string[]>();
  const byArea = new Map<string, string[]>();
  for (const r of rooms) {
    const k = key(r.mapNumber, r.roomNumber);
    links.set(k, r.exits.map((e) => key(e.destination.map, e.destination.x)));
    const a = areas.get(k);
    if (a) byArea.set(a, [...(byArea.get(a) ?? []), k]);
  }
  /** The nearest region (not `own`) within `reach` exits of `from`; ties: a town, then by name. */
  const nearest = (from: readonly string[], reach: number, own: string | undefined): string | null => {
    const seen = new Set(from);
    let ring = [...from];
    for (let d = 0; d <= reach && ring.length > 0; d++) {
      const hits = [...new Set(ring.map((k) => areas.get(k)).filter((a): a is string => !!a && a !== own && regions.has(a)))];
      if (hits.length > 0) return hits.sort((x, y) => Number(towns.has(y)) - Number(towns.has(x)) || x.localeCompare(y))[0];
      const next: string[] = [];
      for (const k of ring) for (const n of links.get(k) ?? []) if (!seen.has(n)) (seen.add(n), next.push(n));
      ring = next;
    }
    return null;
  };
  const byName = new Map<string, string | null>();
  for (const l of loops) {
    if (l.area && regions.has(l.area)) continue;
    const mine = [...new Set(l.steps.flatMap((s) => [s.from, s.to]))];
    const region = nearest(mine, REGION_REACH, l.area)
      ?? (l.area ? (byName.has(l.area) ? byName.get(l.area)! : (byName.set(l.area, nearest(byArea.get(l.area) ?? [], REGION_REACH, l.area)), byName.get(l.area)!)) : null)
      ?? nearest(mine, REGION_FALLBACK_REACH, l.area);
    if (region) l.name = withRegion(l, region);
  }
}

/**
 * A loop's name with its region: a family loop ("<room>: giant rat (part 2)", nav/families.ts) takes it after its
 * area ("<room> (Silvermere): giant rat (part 2)"); any other name at its end.
 */
export function withRegion(l: { name: string; area?: string }, region: string): string {
  const head = l.area ? `${l.area}: ` : null;
  return head && l.name.startsWith(head) ? `${l.area} (${region}): ${l.name.slice(head.length)}` : `${l.name} (${region})`;
}
