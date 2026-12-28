/*
 * Which monsters a room spawns, and what a monster drop changes (SYS-platform-beta/editor-map-build S3: spawns by drag).
 * Pure and browser-safe: the engine's `room.spawn` op and the editor's drag label use the same functions, so the label
 * says exactly what the drop will write.
 *
 * The room's spawn fields (schema.ts rooms; room struct): `byNumber` (genmonster, a fixed monster: non-zero makes
 * every spawn that monster), else `monsterType` (mongroup) with `minIndex`..`maxIndex` (minlevel/maxlevel: a monster of that
 * Spawn Group whose `index` is in range; minIndex 0 = no lower limit, maxIndex 0 = nothing at random), and `maxRegen`
 * (maxmonsters: 0 = never). The same test as the engine's pick (world/generate.ts step 1 and its group filter
 * `_GENERATE_MONSTER`) and the World Checklist's `spawnTest`.
 */

type Rec = Record<string, unknown>;
const num = (v: unknown): number => (typeof v === "number" && Number.isFinite(v) ? v : 0);

/** A monster as the spawn pick reads it. */
export interface SpawnCandidate { id: number; name: string; group: number; index: number }
export const spawnCandidateOf = (m: Rec): SpawnCandidate => ({ id: num(m.id), name: typeof m.name === "string" ? m.name : `monster ${num(m.id)}`, group: num(m.group), index: num(m.index) });

/** The room's spawn fields, read as numbers. */
export interface RoomSpawnFields { monsterType: number; minIndex: number; maxIndex: number; maxRegen: number; byNumber: number }
export const roomSpawnFields = (r: Rec): RoomSpawnFields => ({
  monsterType: num(r.monsterType), minIndex: num(r.minIndex), maxIndex: num(r.maxIndex), maxRegen: num(r.maxRegen), byNumber: num(r.byNumber),
});

/** The monsters the room can spawn, in the list's order (none when maxRegen is 0). */
export function roomSpawns(room: RoomSpawnFields, monsters: readonly SpawnCandidate[]): SpawnCandidate[] {
  if (room.maxRegen <= 0) return [];
  if (room.byNumber > 0) return monsters.filter((m) => m.id === room.byNumber);
  if (room.maxIndex <= 0) return [];
  return monsters.filter((m) => m.group === room.monsterType && (room.minIndex === 0 || room.minIndex <= m.index) && m.index <= room.maxIndex);
}

/**
 * What dropping `monster` on a room does:
 *   - "group": the room spawns from the monster's Spawn Group, its index range widened to take the monster in. A room of
 *     another group (or none: maxIndex 0) gets the monster's group and a range of just its index (`replaced` = the
 *     monsters it spawned before). A fixed Spawn Monster is cleared, or it would still win.
 *   - "only": Spawn Monster = the monster: the room spawns it and nothing else.
 * Either way a Monster Limit of 0 becomes 1, or nothing would spawn. `set` holds only the fields that change.
 */
export type SpawnMode = "group" | "only";
export interface SpawnPlan {
  set: Partial<RoomSpawnFields>;
  /** Who the room spawns after the drop. */
  after: SpawnCandidate[];
  /** The room's Monster Limit after the drop. */
  limit: number;
  /** Who it spawned before and no longer will. */
  dropped: SpawnCandidate[];
  /** The monster already spawned there and nothing changes. */
  same: boolean;
}
export function planSpawn(room: RoomSpawnFields, monster: SpawnCandidate, mode: SpawnMode, monsters: readonly SpawnCandidate[]): SpawnPlan {
  const set: Partial<RoomSpawnFields> = {};
  if (mode === "only") {
    if (room.byNumber !== monster.id) set.byNumber = monster.id;
  } else {
    if (room.byNumber !== 0) set.byNumber = 0;
    const sameGroup = room.monsterType === monster.group && room.maxIndex > 0;
    if (!sameGroup) {
      if (room.monsterType !== monster.group) set.monsterType = monster.group;
      set.minIndex = monster.index;
      set.maxIndex = monster.index;
    } else {
      if (room.minIndex !== 0 && monster.index < room.minIndex) set.minIndex = monster.index;
      if (monster.index > room.maxIndex) set.maxIndex = monster.index;
    }
  }
  if (room.maxRegen <= 0) set.maxRegen = 1;
  for (const k of Object.keys(set) as (keyof RoomSpawnFields)[]) if (set[k] === room[k]) delete set[k];
  const before = roomSpawns(room, monsters);
  const after = roomSpawns({ ...room, ...set }, monsters);
  const ids = new Set(after.map((m) => m.id));
  return { set, after, limit: set.maxRegen ?? room.maxRegen, dropped: before.filter((m) => !ids.has(m.id)), same: Object.keys(set).length === 0 };
}

/** The drag label / status line: "Spawns here: a, b, c." plus what stops spawning; one monster alone also says how many the room fills to. */
export function spawnSaid(plan: SpawnPlan): string {
  const names = (l: readonly SpawnCandidate[]) => l.map((m) => m.name).join(", ");
  const head = plan.after.length ? `Spawns here: ${names(plan.after)}${plan.after.length === 1 && plan.limit > 1 ? `, up to ${plan.limit} at once` : ""}` : "Spawns nothing here";
  return `${head}${plan.dropped.length ? `; no longer ${names(plan.dropped)}` : ""}.`;
}
