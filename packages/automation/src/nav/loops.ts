/**
 * The loop catalogue's types and the helpers its loops are made from (`SYS-platform-beta/nav-loops`, spec
 * `mmud/docs/systems/client-navigation.md` §3.3): what spawns in each room (`SpawnIndex`), the entry level gate and the
 * level-gated pockets. The catalogue's loops are the family loops (`nav/families.ts`); nothing is read from a path file.
 */

import { makesSpawns } from "./spawnReach.js";
import { moveDirection, type PathStep } from "../automation/paths.js";
import type { RoomGraph, RoomNode } from "../model/stream/room-graph.js";
import type { MoveKind, RouteStep } from "./route.js";

export interface LoopLevel {
  min: number;
  max?: number;
}

export interface LoopEntry {
  /** The file's base name, lower case. */
  id: string;
  name: string;
  file: string;
  /** The area most of the loop's rooms are in; "" when none of them has one. */
  area: string;
  /** A stated level range: only a generated loop has one. A built-in loop is always null (`estimate` instead). */
  level: LoopLevel | null;
  /** Estimated from the monsters that spawn in the loop's rooms (built-in loops; none when nothing spawns there). */
  estimate?: number;
  monsters: string[];
  /** Words the search finds it by, never shown: its rooms' names and its area's way in (`nav/searchWords.ts`). */
  words?: string[];
  steps: RouteStep[];
  /**
   * Made by the loop generator (`nav/generate.ts`, saved in the travel store, never in the catalogue); or a recorded path
   * the player added to Loops (`nav/recordedLoop.ts`, saved likewise: SYS-platform-beta/nav-path-banking); or a starter
   * loop the generator made with the catalogue from the world's spawns (`starterLoops`: SYS-platform-beta/nav-starter-loops).
   * A loop saved by an older client may carry another value or extra fields; readers treat any other value as plain.
   */
  source: "generated" | "recorded" | "starter";
  /** A generated loop: why it picked its rooms, monsters and gates (`nav/generate.ts`). */
  why?: import("./generate.js").LoopWhy;
}

/** The fields of an engine `rooms.json` entry that say what spawns there (`world/generate.ts`). */
export interface SpawnRoom {
  mapNumber: number;
  roomNumber: number;
  /** A random spawn picks a monster of group `monsterType` with `minIndex <= index <= maxIndex` (minIndex 0: no lower bound; maxIndex 0: none). */
  monsterType: number;
  minIndex: number;
  maxIndex: number;
  /** Ids into `spawnmonsters.json`: monsters fixed to the room. */
  spawnMonsters: number[];
  /**
   * The room's specific monster, a monster template id (0 or absent: none). The room regenerates it whenever none homed
   * there is alive (engine `world/bootFill.ts`), so a loop through the room meets it.
   */
  permNpc?: number;
  /**
   * The room's Spawn Monster, a monster template id (0 or absent: none): every spawn makes it and the group range is never
   * drawn from (engine `world/generate.ts`, `generate_monster`).
   */
  byNumber?: number;
  /** The room's flag bits; bit 1: no monster standing in it lands a round (engine `world/roomAttributes.ts` `isProtectedRoom`). */
  attributes?: number;
  /** Where the room's exits lead, for the monsters that can walk in (`spawnReach.ts`). */
  exits?: readonly { destination: { map: number; x: number }; type?: number }[];
  /** A room on the same map that caps its area, and the cap it holds there (0: the area's rooms make nothing; `spawnReach.ts`). */
  controlRoom?: number;
  areaMax?: number;
  /** The spell the room casts on who enters. */
  roomSpell?: number;
  /**
   * How the room refills (`SYS-platform-beta/nav-loop-small-area-audit`, catalog `roomSupply`): `roomType` 2 arena, 3 lair,
   * 0 normal (engine `world/respawn.ts`); `maxRegen` the most monsters it makes room for; `regenDelay` minutes after a kill
   * before it refills (0: the server's, 5).
   */
  roomType?: number;
  maxRegen?: number;
  regenDelay?: number;
}

export interface SpawnMonster {
  id: number;
  name: string;
  group: number;
  index: number;
  /**
   * The monster record's CharmLvL (DAT +280, template +0x118): the lowest player level that can Enslave it
   * (`_CAST_MONSTER_TARGET` ability 6 gate, `player.+0x94 >= tmpl.+0x118`; mmud/docs/cast-monster-target-decode.md §b).
   * It is the only level-valued field the monster record carries (the rest are experience, expMulti, maxHp), so it is
   * the loop-level proxy; 99 and up are "never" markers, not levels. `SYS-platform-beta/nav-level-estimate-source`:
   * against the 81 rated loops that also have a spawn estimate it lands a median 5 levels off the stated range's middle.
   */
  charmLvl: number;
  /**
   * The record's slot in the game's monster list (`monqref`, WCCKNMSR step order): a room's random spawn takes its candidates
   * in this order (engine `world/respawn.ts` `buildSpawnTable`), and the order sets each one's odds (`pickShares`). Absent:
   * the id's order.
   */
  physicalOrder?: number;
  /** How many may live at once (DAT GameLimit); 0 or absent: no limit. With experience, the boss rule (`nav/families.ts`). */
  gameLimit?: number;
  /** Hours before a monster limited to one is made again after its death (DAT RegenTime; engine `world/respawn.ts` `uniqueRespawnRefused`). */
  regenTime?: number;
  /** The monster record's alignment (DAT; engine templates.ts): with `group`, whether it attacks on sight (`calm`, catalog.ts). */
  alignment?: number;
  /** The record's Type (DAT): 3 never moves (engine `world/wander.ts` `moveRefused`). Read by `spawnReach.ts`. */
  monsterType?: number;
  /** Experience for the kill (DAT); 0 marks a monster nobody farms (a shopkeeper, a practice dummy). Absent: unknown. */
  experience?: number;
  /** The kill's experience multiplier (`killExp` = expMulti x experience); absent counts as 1. */
  expMulti?: number;
  maxHp?: number;
  /** The energy a round starts with (DAT; engine templates.ts): the round's swings spend it (engine combat/autocombat.ts). */
  maxEnergy?: number;
  /** Each action slot's energy cost (DAT; engine combat/fighter.ts `energyCost`): a swing or slot cast pays it. */
  energyCost?: readonly number[];
  /** Each action slot's top damage (DAT, up to five; a spell slot's word is its cast level, not damage). */
  maxDamage?: readonly number[];
  /** Each action slot's type (1 = attack, 2 = spell; engine templates.ts): a spell slot's damage word is no damage. */
  actionTypes?: readonly number[];
  /** Each action slot's threshold: a draw of 0-99 below it picks the slot (engine combat/autocombat.ts `pickActionSlot`). */
  actionThresholds?: readonly number[];
  /** An attack slot's accuracy; a spell slot's spell id (engine templates.ts). */
  accuracy?: readonly number[];
  /** The slots' min-damage words (a spell slot's is its cast chance); [4] is the cast level an on-hit spell is handed (engine combat/autocombat.ts). */
  minDamage?: readonly number[];
  /** The monster's own abilities; 4 adds to each blow (engine combat/fighter.ts `damageBonus`). */
  abilities?: readonly { id: number; value: number }[];
  /** The between-round spells and their cast levels (engine `castMonsterBetweenRounds`). */
  spells?: readonly number[];
  spellCastLevels?: readonly number[];
  /** Their thresholds, as `actionThresholds`; a draw above them all casts nothing. */
  spellAccuracy?: readonly number[];
  /** Each attack slot's on-hit spell, cast when that blow lands (engine combat/monsterHitSpell.ts, F-156). */
  attackHitSpell?: readonly number[];
  /** The drop slots (`monsters.json`): item id and chance; read for a gated loop's gate-key droppers (`nav/gateDrops.ts`). */
  drops?: readonly { itemId: number; chance: number }[];
  /** The spell it casts as it dies (DAT; engine world/monsterDeath.ts): a Summon there brings a monster (catalog `summons`). */
  deathSpellNumber?: number;
  /** The spell it casts as it is made (engine world/generate.ts). */
  createSpellNumber?: number;
}

/** A spell's damage words (`spells.json`; engine combat/monsterHitSpell.ts `magnitudeRoll`). */
export interface SpawnSpell {
  id: number;
  max: number;
  maxIncrease: number;
  lvlsMaxIncr: number;
  abilities: readonly { id: number; value: number }[];
  /** Read for a death cast's Summon (catalog `deathSummons`): the low roll, its raise, the target type and the duration. */
  min?: number;
  minIncrease?: number;
  lvlsMinIncr?: number;
  target?: number;
  duration?: number;
  /** Which resistance cuts it (engine combat/monsterHitSpell.ts `RESIST_BY_ATTACK_TYPE`). */
  spellType?: number;
  typeOfAttack?: number;
  /** 2 = a magic resistance save may stop the cast; 1 = only with ability 51 (engine monsterHitSpell.ts `resistRoll`). */
  typeOfResists?: number;
}

export interface LoopData {
  rooms: readonly SpawnRoom[];
  monsters: readonly SpawnMonster[];
  /** `spawnmonsters.json` rows: id → the monster template it spawns. */
  spawns: readonly { id: number; monsterTemplateId: number }[];
  /** `spells.json`, for the damage a monster's spells can do (catalog `hit`). Absent: attacks only. */
  spells?: readonly SpawnSpell[];
  /** `items.json` and what the text blocks bring (`spawnReach.ts` `scriptBrought`): monsters that can turn up outside their own rooms. Absent: none known. */
  items?: readonly { abilities?: readonly { id: number; value?: number }[] }[];
  scripted?: { monsters: ReadonlyMap<number, ReadonlySet<string> | null>; spells: ReadonlySet<number> };
}

/**
 * How a monster's level is read: its CharmLvl plus `offset`. `loops`/`error` were the fit's sample size and median miss
 * when the offset was fitted on imported path files; that input is gone (owner s455, client-navigation.md §18), so both
 * are 0 and the shape stays only because saved generated loops keep it in their `why`.
 */
export interface LevelCalibration {
  offset: number;
  loops: number;
  error: number;
}

/**
 * A monster's level is its CharmLvl, the lowest character level the game lets Enslave it (`_CAST_MONSTER_TARGET` ability 6,
 * `castMonsterTarget.ts`: refused while the caster's level is below it): the one level the game itself gives a monster
 * (`SYS-platform-beta/nav-loop-builder`, owner s455: game data only). Checked against the DAT's level-gated pockets
 * (s455): two-sided gates hold CharmLvl near their levels (Dungeon 1-3: median 1; Crypt 1-10: 8; level-10 pockets: 5-15),
 * and the 37+ areas hold CharmLvl 40-50, at or above their floor. A kills-per-level reading of monster experience against
 * the experience table was tried and refuted: it puts CharmLvl 45 at level 15, against the game's own 37+ gates.
 */
export const DEFAULT_CALIBRATION: LevelCalibration = { offset: 0, loops: 0, error: 0 };

export const CHARM_NEVER = 99;

/**
 * SYS-platform-beta/load-prey-level-proxy-stats (s541): a level for a monster whose CharmLvl is "never" (99 and up: it can't
 * be charmed, which says nothing of how hard it is; 578 of the 988 templates that give experience), read on CharmLvl's own
 * scale from the kill's experience and the monster's hit points. Least squares over the 364 templates with experience and
 * CharmLvl 1-98: -31.78 + 2.10 ln(kill experience) + 9.04 ln(max HP); Spearman 0.86 against CharmLvl there, median miss
 * 5.1 levels (CharmLvl's own miss against the rated loops: 5). Null without both. The engine's soak population reads the same
 * (engine harness/soak/population.ts `statLevel`).
 */
export function statLevel(killExp: number, maxHp: number): number | null {
  if (!(killExp > 0) || !(maxHp > 0)) return null;
  return Math.max(1, Math.round(-31.78 + 2.1 * Math.log(killExp) + 9.04 * Math.log(maxHp)));
}

/** The exits into each room, for `entryLevelGate`. */
function exitsInto(graph: RoomGraph): Map<string, { from: string; exit: RoomNode["exits"][number] }[]> {
  const into = new Map<string, { from: string; exit: RoomNode["exits"][number] }[]>();
  for (const node of graph.rooms.values()) {
    for (const exit of node.exits) {
      const list = into.get(exit.destKey);
      if (list) list.push({ from: node.key, exit });
      else into.set(exit.destKey, [{ from: node.key, exit }]);
    }
  }
  return into;
}

/**
 * The levels every way into the loop's rooms lets through (`SYS-platform-beta/nav-level-band-review`): walking back from
 * them over exits without a level gate (type 0xf, `nav/gates.ts`), the rooms reached are a pocket fenced by level gates
 * when they are under half the world; then the widest of those gates. Else null. The Newhaven Arena caps entry at level 3,
 * so a loop in it is held to levels 1-3 (a starter's floor may then rise for its strongest monster: `nav/generate.ts`
 * `lapLevels`, the arena's levels 2-3).
 */
export function entryLevelGate(into: ReadonlyMap<string, readonly { from: string; exit: RoomNode["exits"][number] }[]>, rooms: readonly string[], worldSize: number): LoopLevel | null {
  const seen = new Set(rooms);
  const queue = [...rooms];
  let band: { min: number; max: number } | null = null;
  while (queue.length) {
    const r = queue.pop()!;
    for (const { from, exit } of into.get(r) ?? []) {
      if (seen.has(from)) continue;
      const g = exit.gate;
      if (g?.k === "level") {
        const min = Math.max(1, g.min);
        // A top of 99 or 999 is the builders' open end (rooms.json gates 37-99, 10-999), not a level band's top.
        const max = g.max === 0 || g.max >= 99 ? Infinity : g.max;
        band = band ? { min: Math.min(band.min, min), max: Math.max(band.max, max) } : { min, max };
        continue;
      }
      seen.add(from);
      queue.push(from);
    }
    if (seen.size * 2 >= worldSize) return null;
  }
  if (!band) return null;
  return band.max === Infinity ? { min: band.min } : { min: band.min, max: band.max };
}

/**
 * `entryLevelGate` for each of `keys` on its own, for the loop generator (`SYS-platform-beta/nav-cave-bear-loop`): the
 * level band of the gated pocket each room is in; rooms open to the world are left out. A room some open room reaches
 * without a level gate is open too, so most rooms stop at their first open neighbour.
 */
export function pocketGates(graph: RoomGraph, keys: Iterable<string>): Map<string, LoopLevel> {
  const into = exitsInto(graph);
  const size = graph.rooms.size;
  const open = new Set<string>();
  const out = new Map<string, LoopLevel>();
  for (const key of keys) {
    const seen = new Set([key]);
    const queue = [key];
    let band: { min: number; max: number } | null = null;
    let isOpen = false;
    while (queue.length && !isOpen) {
      const r = queue.pop()!;
      for (const { from, exit } of into.get(r) ?? []) {
        if (seen.has(from)) continue;
        const g = exit.gate;
        if (g?.k === "level") {
          const min = Math.max(1, g.min);
          const max = g.max === 0 || g.max >= 99 ? Infinity : g.max;
          band = band ? { min: Math.min(band.min, min), max: Math.max(band.max, max) } : { min, max };
          continue;
        }
        if (open.has(from)) {
          isOpen = true;
          break;
        }
        seen.add(from);
        queue.push(from);
      }
      if (seen.size * 2 >= size) isOpen = true;
    }
    if (isOpen) open.add(key);
    if (isOpen || !band) continue;
    out.set(key, band.max === Infinity ? { min: band.min } : { min: band.min, max: band.max });
  }
  return out;
}


/** What spawns in each room, by name and level, from the room's fields and the monster tables. */
export class SpawnIndex {
  private byGroup = new Map<number, SpawnMonster[]>();
  private byId: Map<number, SpawnMonster>;
  private spawnTemplate: Map<number, number>;
  private rooms: Map<string, SpawnRoom>;

  constructor(data: LoopData) {
    for (const m of data.monsters) {
      const list = this.byGroup.get(m.group);
      if (list) list.push(m);
      else this.byGroup.set(m.group, [m]);
    }
    this.byId = new Map(data.monsters.map((m) => [m.id, m]));
    this.spawnTemplate = new Map(data.spawns.map((s) => [s.id, s.monsterTemplateId]));
    this.rooms = new Map(data.rooms.map((r) => [`${r.mapNumber}:${r.roomNumber}`, r]));
  }

  /**
   * The distinct monster templates the room makes: its specific monster, its spawn list, and its Spawn Monster (`byNumber`) or,
   * without one, its group range (the game never draws from the range of a room that has one: loop-fixed-monster-rooms).
   */
  at(key: string): SpawnMonster[] {
    const r = this.rooms.get(key);
    if (!r) return [];
    // Its area may hold none, or no pass fills its type: only what is fixed to the room is made there (loop-rooms-make-nothing).
    if (!makesSpawns(r, (k) => this.rooms.get(k))) return this.withOwn(r, []);
    const own = r.byNumber ? this.byId.get(r.byNumber) : undefined;
    return this.withOwn(r, r.byNumber ? (own ? [own] : []) : this.range(r));
  }

  /** What the room lists, made there or not: `at` without the test that it makes any. Loops are grouped by it (families.ts). */
  listed(key: string): SpawnMonster[] {
    const r = this.rooms.get(key);
    if (!r) return [];
    const own = r.byNumber ? this.byId.get(r.byNumber) : undefined;
    return this.withOwn(r, r.byNumber ? (own ? [own] : []) : this.range(r));
  }

  /** `at`, with the group range listed even where the room never draws from it: its monsters may still walk in (catalog `roundRisk`). */
  nearby(key: string): SpawnMonster[] {
    const r = this.rooms.get(key);
    return r ? this.withOwn(r, this.range(r)) : [];
  }

  private range(r: SpawnRoom): SpawnMonster[] {
    if (r.maxIndex <= 0) return [];
    return (this.byGroup.get(r.monsterType) ?? []).filter((m) => (r.minIndex === 0 || r.minIndex <= m.index) && m.index <= r.maxIndex);
  }

  private withOwn(r: SpawnRoom, drawn: readonly SpawnMonster[]): SpawnMonster[] {
    const out = new Map<number, SpawnMonster>();
    // SYS-platform-beta/nav-spawn-permnpc: the room's specific monster too, first (a destination is named for it).
    const fixed = r.permNpc ? this.byId.get(r.permNpc) : undefined;
    if (fixed) out.set(fixed.id, fixed);
    for (const sid of r.spawnMonsters) {
      const m = this.byId.get(this.spawnTemplate.get(sid) ?? -1);
      if (m) out.set(m.id, m);
    }
    for (const m of drawn) out.set(m.id, m);
    return [...out.values()];
  }
}

function kindOf(step: PathStep): MoveKind {
  if (!moveDirection(step.command)) return "text";
  const first = step.fallback?.split(",")[0].trim().toLowerCase() ?? "";
  if (!first) return "walk";
  if (first.startsWith("bash") || first.startsWith("open")) return "door";
  if (first.startsWith("search") || first.startsWith("sea ") || first === "sea") return "search";
  if (first.startsWith("use ")) return "key";
  return "hidden";
}

/** The path's steps as route steps: each ends in the next step's room, the last in the first's. */
export function toRouteSteps(steps: readonly PathStep[]): RouteStep[] {
  return steps.map((s, i) => {
    const retry = s.fallback?.split(",").map((r) => r.trim()).filter(Boolean);
    return {
      from: s.from,
      to: steps[(i + 1) % steps.length].from,
      command: s.command,
      kind: kindOf(s),
      ...(retry?.length ? { retry } : {}),
    };
  });
}
