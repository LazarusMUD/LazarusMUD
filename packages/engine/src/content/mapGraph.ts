/**
 * The map view's data (SYS-platform-beta/editor-map-view, slice 1): the maps of a world and, per map, its rooms as a graph,
 * worked out from the records only. The editor lays the graph out itself (one cell per room); this side says what is there:
 * each room's exits with their raw type, and the marks a builder looks for (start and recall room, the shop a room serves,
 * rooms that can make a monster). Raw numbers only: the editor names exit and shop types from game-model's tables.
 */
import { roomId, roomSpawnFields, spawnCandidateOf, type RoomSpawnFields, type SpawnCandidate } from "@lazarus/game-model";
import { anchor, shopOfRoom, spawnTest, type RecordsOf } from "./worldChecklist.js";

type Rec = Record<string, unknown>;
const num = (v: unknown): number => (typeof v === "number" ? v : 0);
const str = (v: unknown): string => (typeof v === "string" ? v : "");

export interface MapSummary {
  map: number;
  rooms: number;
}

export interface MapExit {
  /** The exit's direction index (shared/directions.ts). */
  direction: number;
  /** The raw exit type (commands/move.ts checkExitType); 0 = open. */
  type: number;
  /** The destination room id, or null when the exit names no room (x 0 or missing). */
  to: string | null;
  /** The destination is on another map. */
  otherMap: boolean;
  /** The destination names a room that is not in the world. */
  missing: boolean;
}

export interface MapRoom {
  id: string;
  room: number;
  name: string;
  exits: MapExit[];
  /** The shopType of the shop the room serves (roomType 1 + shopNum), else null. */
  shopType: number | null;
  /** The room can make a monster (world/generate.ts gates). */
  spawns: boolean;
  /** Its spawn fields (editor-map-build S3: the monster drop's label plans from them with game-model planSpawn). */
  spawn: RoomSpawnFields;
  start: boolean;
  recall: boolean;
}

export interface MapGraph {
  map: number;
  rooms: MapRoom[];
}

/** Every monster as the spawn pick reads it (Spawn Group, Spawn Index), by group then index: the map's Monsters list. */
export function spawnMonsters(records: RecordsOf): SpawnCandidate[] {
  return records("monsters").map(spawnCandidateOf).sort((a, b) => a.group - b.group || a.index - b.index || a.id - b.id);
}

/** Every map that holds a room, in map order, with its room count. */
export function listMaps(records: RecordsOf): MapSummary[] {
  const counts = new Map<number, number>();
  for (const r of records("rooms")) counts.set(num(r.mapNumber), (counts.get(num(r.mapNumber)) ?? 0) + 1);
  return [...counts].sort((a, b) => a[0] - b[0]).map(([map, rooms]) => ({ map, rooms }));
}

/** One map's rooms, in room order; null when the map has no room. */
export function mapGraph(records: RecordsOf, map: number): MapGraph | null {
  const all = records("rooms");
  const inMap = all.filter((r) => num(r.mapNumber) === map).sort((a, b) => num(a.roomNumber) - num(b.roomNumber));
  if (inMap.length === 0) return null;
  const known = new Set(all.map((r) => roomId(num(r.mapNumber), num(r.roomNumber))));
  const shopOf = shopOfRoom(new Map(records("shops").map((s) => [num(s.id), s])));
  const canSpawn = spawnTest(records("monsters"));
  const world = records("world")[0];
  const start = anchor(world, "startRoom");
  const recall = anchor(world, "recallRoom");
  const rooms = inMap.map((r): MapRoom => {
    const id = roomId(map, num(r.roomNumber));
    const exits = ((r.exits as Rec[] | undefined) ?? []).map((e): MapExit => {
      const d = e.destination as { map?: unknown; x?: unknown } | undefined;
      const to = typeof d?.map === "number" && typeof d.x === "number" && d.x > 0 ? roomId(d.map, d.x) : null;
      return { direction: num(e.direction), type: num(e.type), to, otherMap: to !== null && d!.map !== map, missing: to !== null && !known.has(to) };
    });
    const shop = shopOf(r);
    return {
      id, room: num(r.roomNumber), name: str(r.name), exits,
      shopType: shop ? num(shop.shopType) : null, spawns: canSpawn(r), spawn: roomSpawnFields(r), start: id === start, recall: id === recall,
    };
  });
  return { map, rooms };
}
