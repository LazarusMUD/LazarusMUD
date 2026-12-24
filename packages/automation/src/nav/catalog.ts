/**
 * The travel overlay's built-in catalogue (`/data/nav.json`, spec `mmud/docs/systems/client-navigation.md`
 * §3): destinations and loops, built from the operator's BYO data by the game server's game-data worker
 * (`headless/navDataWorker.ts`) and by `vite dev`. Pure: the caller reads the files and hands them in.
 */

import type { DeadlyMonsters } from "../model/partySignal.js";
import { addLoopWords, shopClassWords, type LearnClass } from "./searchWords.js";
import type { LightOuts } from "./lightOut.js";
import { nameLoopRegions, regionNames } from "./loopRegions.js";
import { assignAreas, type EngineMap } from "./areas.js";
import { buildDestinations, buildTrainers, tradeRooms, type Destination, type DestinationShop, type TrainerRoom } from "./destinations.js";
import { DEFAULT_CALIBRATION, pocketGates, SpawnIndex, type LevelCalibration, type LoopData, type SpawnMonster, type SpawnRoom, type SpawnSpell, type LoopEntry, type LoopLevel } from "./loops.js";
import { makesMonsters, makesSpawns, monsterReach, ownRemade } from "./spawnReach.js";
import { familyLoops } from "./families.js";
import { dropSmallStarved } from "./smallLoops.js";
import { waivedReach } from "./route.js";
import { DARK_BELOW } from "./gates.js";
import type { QuestDetectors, QuestLandings } from "./questLearn.js";
import { buildRoomGraph, type RoomGraph } from "../model/stream/room-graph.js";
import type { BuffCandidate, BuffCast } from "./buffNames.js";
import type { EngineRoom, LayoutRoom } from "../model/stream/rooms-layout.js";
import type { CureKind } from "../automation/itemUse.js";
import { keyDropRows, markGateDrops, type GateDrop } from "./gateDrops.js";
import type { WorldClass } from "./classId.js";

export interface NavCatalog {
  destinations: Destination[];
  loops: LoopEntry[];
  /** Training rooms, for the loop runner's trip to the trainer; absent in a catalogue built before them. */
  trainers?: TrainerRoom[];
  /** Gettable items' names and weights, for the loop pickup list and its carry limit (nav-loot-pickup). */
  items?: CatalogItem[];
  /** What spawns where, for the loop generator (`nav/generate.ts`); absent in a catalogue built before it. */
  spawnTable?: SpawnTable;
  /**
   * Every key item's droppers from the game's drop rows (`keyDropRows`; nav-loop-key-drop-steer, owner s769): a loop run under
   * LOOPDROPS `seen` may fetch any key it needs from them. Absent in an older catalogue; the server leaves it out under `off`.
   */
  keyDrops?: GateDrop[];
  /** Spawning rooms too dark to see in without a light (`darkRooms`), for the loop card's note; absent in an older catalogue. */
  dark?: string[];
  /** Each of those rooms' own light, by key (`darkRooms`), so a loop can say how dark its darkest room is; absent in an older catalogue. */
  darkLight?: Record<string, number>;
  /** Area names for the maps' labels (client-map-area-labels): `rooms` maps `map:room` to an index in `names`. */
  roomAreas?: RoomAreas;
  /** client-spell-icon-from-world: spellKey(short, name) -> the Action Bar icon word the world set on that spell (nav/spellIcons.ts). */
  spellIcons?: Record<string, string>;
  /** An `st` line a single spell prints -> that spell's short name (nav/buffNames.ts), for the Party panel's buff tags. */
  buffNames?: Record<string, string>;
  /** The same lines -> the spell's full name, for the buff tags' hover/tap list. */
  buffFullNames?: Record<string, string>;
  /** party-buff-names-from-casts: the spells that put a line under `st`, with their cast lines (nav/buffNames.ts buildBuffCasts). */
  buffCasts?: BuffCast[];
  /** Each `st` line -> every spell that prints it: the only names a buff tag may take from what a member reports. */
  buffCandidates?: Record<string, BuffCandidate[]>;
  /** nav-quest-step-earned: the game lines that prove a quest stage reached (`nav/questLearn.ts` buildQuestDetectors); absent in an older catalogue. */
  questDetectors?: QuestDetectors;
  /** nav-quest-darkwood-landing: a move only a reached quest stage makes (`nav/questLearn.ts` buildQuestLandings); absent in an older catalogue. */
  questLandings?: QuestLandings;
  /** runner-burnout-phantom-lamp: each light's burn-out line -> the lights that print it (`nav/lightOut.ts` buildLightOuts); absent in an older catalogue. */
  lightOuts?: LightOuts;
  /** The world's classes (`classes.json` id + name): the client's class id from the name the game prints (`classId.ts`). */
  classes?: WorldClass[];
  /** Each class's fight-window ceiling over its level by class id (nav/classWindow.ts), for the Suggested loops; absent in an older catalogue. */
  classWindows?: Record<string, number>;
  /** How many levels lower a class's Suggested loops sit, by class id (nav/classWindow.ts `classLower`): the full casters only; absent in an older catalogue. */
  classLower?: Record<string, number>;
  /** The world's start room and death-recall room (`map:room`, the engine's `world.json`): the client and the bots plan from the same rooms. Absent in an older catalogue. */
  startRoom?: string;
  recallRoom?: string;
}

/** Every room's area, compactly (`nav/areas.ts` assignAreas): one name list, one index per room. */
export interface RoomAreas {
  names: string[];
  rooms: Record<string, number>;
}

export function packRoomAreas(areas: ReadonlyMap<string, string>): RoomAreas {
  const names: string[] = [];
  const at = new Map<string, number>();
  const rooms: Record<string, number> = {};
  for (const [k, name] of areas) {
    if (!at.has(name)) at.set(name, names.push(name) - 1);
    rooms[k] = at.get(name)!;
  }
  return { names, rooms };
}

export { DARK_BELOW };

/** Keys of the rooms whose own light is under `DARK_BELOW`: a character carrying no light sees nothing there. */
export function darkRooms(rooms: readonly { mapNumber: number; roomNumber: number; lightLevel?: number }[], only?: ReadonlySet<string>): string[] {
  const out: string[] = [];
  for (const r of rooms) {
    const key = `${r.mapNumber}:${r.roomNumber}`;
    if ((r.lightLevel ?? 0) < DARK_BELOW && (!only || only.has(key))) out.push(key);
  }
  return out;
}

/** The light of each room `darkRooms` keys, for `NavCatalog.darkLight`. */
export function darkLights(rooms: readonly { mapNumber: number; roomNumber: number; lightLevel?: number }[], keys: readonly string[]): Record<string, number> {
  const want = new Set(keys);
  const out: Record<string, number> = {};
  for (const r of rooms) {
    const key = `${r.mapNumber}:${r.roomNumber}`;
    if (want.has(key)) out[key] = r.lightLevel ?? 0;
  }
  return out;
}

/**
 * What spawns in each room, compactly (`SYS-platform-beta/nav-loop-generator`; owner ruling (a) 2026-11-01: spawn tables
 * and monster data are community knowledge, so the client may hold them). Rooms that share a spawn set and an area share
 * one entry of `sets`. A monster's level is its CharmLvl plus `calibration.offset`; a CharmLvl of 99 or more has none.
 */
export interface SpawnTable {
  /**
   * `exp`: a kill's experience; `hp`: its most hit points; `hit`: the hardest single hit it can land, attacks and damage
   * spells (`monsterTopHit`; the builder's "similar"; bots' plans, `GenerateRequest.maxHit`); `calm`: it never attacks a
   * character who is not evil unless attacked first (`calmOnSight`), so a bot's hit cap passes it by (`hardRooms`); `round`:
   * the most it can deal in one round to a character with no resistances (`topRoundAgainst`), and `deals` what that is made
   * of, for a character with them: read for the rooms it can kill a character in (`lethalRooms`); `foe`: a calm one that does
   * attack a character with 40 or more evil points (`attacksEvil`), and `spare` one that never attacks such a character
   * first (`sparesEvil`): both read by the round warning alone. `lim`: how many may live at once; `regen`: for one held to one,
   * the hours before the game makes it again after its death, so a pick of it makes nothing (`nav/generate.ts` `lapSupply`).
   * `more`: how many further monsters the game makes with it, by the spell it casts as it is made (`createBrings`), and
   * `moreExp` the experience of those together (`SYS-platform-beta/nav-lap-supply-gang-over`).
   */
  monsters: { id?: number; name: string; charm: number; exp?: number; hp?: number; hit?: number; round?: number; deals?: RoundDeals; calm?: true; foe?: true; spare?: true; lim?: number; regen?: number; more?: number; moreExp?: number }[];
  /**
   * `m`: indexes into `monsters`; `a`: index into `areas`, -1 for none. `w` (parallel to `m`): each monster's share of the
   * set's spawns by the game's pick odds (`pickShares`), summing to 1; absent in an older catalogue
   * (`SYS-platform-beta/nav-loop-families`).
   */
  sets: { m: number[]; a: number; w?: number[] }[];
  areas: string[];
  /** `map:room` → index into `sets`, what the room makes; rooms where nothing spawns are left out. */
  rooms: Record<string, number>;
  /**
   * `map:room` → indexes into `monsters`, for a room whose monsters the round warning judges are not its set's (`roundRisk`,
   * SYS-platform-beta/warning-for-monster-not-there). Absent: none, or an older catalogue.
   */
  risk?: Record<string, number[]>;
  /**
   * `map:room` → index into `sets`, for a room that lists monsters it never makes (`SpawnIndex.listed`): its area may hold none,
   * or no pass fills its type. `rooms` has what it does make, if anything. Its monsters may still walk in, so a search for one
   * and a bot's hit cap read it (`listedRooms`); cards and the loop builder don't (SYS-platform-beta/loop-empty-rooms-counted).
   * Absent: none, or an older catalogue.
   */
  listed?: Record<string, number>;
  calibration: LevelCalibration;
  /**
   * Spawn rooms inside a pocket fenced by level gates (`pocketGates`): `map:room` → the levels let in. The generator holds
   * their monsters' levels to it, as a family loop's level is held to its gates (the Newhaven Arena and its Small Cavern:
   * held to 1-3, then raised to 2-3 for its cave bear lair, nav/families.ts `LAIR_TOP_GAP`).
   */
  gates?: Record<string, LoopLevel>;
  /**
   * `map:room` → the most monsters a minute the room can make for one character (`roomSupply`); absent in an older catalogue.
   * `SYS-platform-beta/nav-loop-small-area-audit`: a starter lap's sum says whether it starves (`STARVED_SUPPLY`).
   */
  supply?: Record<string, number>;
  /**
   * `map:room` → 2 for an arena room, 3 for a lair; a normal room has no entry. A lap's supply reads the three kinds
   * differently (`nav/generate.ts` `lapSupply`, `SYS-platform-beta/nav-loop-supply-check`); absent in an older catalogue.
   */
  kind?: Record<string, number>;
  /**
   * `map:room` → the most monsters a lair (room type 3) holds at once (`maxRegen`), where that is more than one; absent in an
   * older catalogue. Any other room makes a monster only while it holds fewer than the players there (engine world/respawn.ts),
   * so one at a time for one character. `SYS-platform-beta/nav-loop-danger-room-crowds` (`loopDanger.ts`).
   */
  crowd?: Record<string, number>;
  /**
   * `map:room` → index into `monsters`: the room's own monster, made again at the next step in with no wait after its death
   * (`spawnReach.ts` `ownRemade`), so a lap meets one a visit (`nav/generate.ts` `lapSupply`). Absent: none, or an older
   * catalogue. `SYS-platform-beta/nav-drop-small-starved-loops`.
   */
  own?: Record<string, number>;
  /**
   * SYS-platform-beta/nav-errand-summoned-droppers: a monster another one brings as it dies (`m`, lower-cased) and that one
   * (`by`): the summoned one appears where `by` dies, so `by`'s spawn rooms are its lair (keyDetour.ts `lairOffers`): monster
   * 181, brought by monster 180 at 7:1285. Absent: none, or an older catalogue.
   */
  summons?: { m: string; by: string }[];
  /**
   * SYS-platform-beta/nav-gated-loop-level-way: a monster a room script brings when its phrase is typed there (`m`, lower-cased;
   * layout `scriptSummons`), had in that room after the phrase (keyDetour.ts `lairOffers`): the obsidian statue, brought by
   * `touch statue` at the Black Steel Gate 8:461, drops the gate key. Absent: none, or an older catalogue.
   */
  called?: { m: string; at: string; phrase: string }[];
}

/**
 * The game's spawn pacing (engine `world/respawn.ts`, `world/generate.ts`): a pass every 5 s (the monster-generation-rate server setting, `serverSettings.ts`), and a room that saw a kill waits its `regenDelay` minutes
 * or the server's 5 (the regen-minutes setting), before it makes more. An arena room skips the wait.
 */
const GEN_PASSES_A_MINUTE = 60 / 5;
// cap: internal the server regenerates every 5 minutes; a pacing figure for yield estimates
const SERVER_REGEN_MIN = 5;
/** The pass-1 rolls (respawn.ts): below 90 in an arena, below 5 in a normal room, of genrdn(1,100) drawn as 1-99. */
const ARENA_ODDS = 89 / 99;

/**
 * The most monsters a minute `r` can make for one character, from its data: a lair (type 3) fills to `maxRegen` once its
 * delay is past; a normal room (type 0) makes one while it holds fewer monsters than players, so one at a time alone, after
 * the delay; an arena (type 2) one nearly every pass, no delay. Other room types make none. This is the room's own limit
 * with a character always beside it. A lap's rooms are not all attended at once, so a lap's figure is `nav/generate.ts`
 * `lapSupply`, never the sum of these (`SYS-platform-beta/nav-loop-supply-check`). It leaves out wanderers walking in and
 * the room's own permNpc (`SpawnTable.own`, which `lapSupply` adds by the visit).
 */
export function roomSupply(r: Pick<SpawnRoom, "roomType" | "maxRegen" | "regenDelay">): number {
  const cap = r.maxRegen ?? 0;
  if (cap <= 0) return 0;
  const delay = r.regenDelay || SERVER_REGEN_MIN;
  switch (r.roomType ?? 0) {
    case 2: return GEN_PASSES_A_MINUTE * ARENA_ODDS;
    case 3: return cap / delay;
    case 0: return 1 / delay;
    default: return 0;
  }
}

/** Ability 4, the attacking-damage alteration: added to each of a monster's blows (engine combat/fighter.ts `damageBonus`). */
const MONSTER_DAMAGE_BONUS = 4;
/** Abilities 1 (damage ignoring armour) and 17 (damage): a spell that hurts (engine combat/monsterHitSpell.ts). */
const DAMAGE_ABILITIES = new Set([1, 17]);

/** Ability 8, the drain: it hurts at once only in a spell without a duration (engine monsterHitSpell.ts `castCore` case 8). */
const DRAIN_ABILITY = 8;

/**
 * A damage spell's top roll at `level` (`magnitudeRoll`: max + level * maxIncrease / lvlsMaxIncr); 0 for any other spell. A
 * drain with no duration is a damage spell too (`SYS-platform-beta/round-odds-left-out`).
 */
function spellTop(spells: ReadonlyMap<number, SpawnSpell>, id: number, level: number): number {
  const s = spells.get(id);
  if (!s || !s.abilities.some((a) => DAMAGE_ABILITIES.has(a.id) || (a.id === DRAIN_ABILITY && !s.duration))) return 0;
  return s.max + (s.lvlsMaxIncr ? Math.trunc((level * s.maxIncrease) / s.lvlsMaxIncr) : 0);
}

/**
 * The hardest single hit a monster can land on you, from its data (`SYS-platform-beta/bots-hit-cap-gaps`, s515): its
 * hardest attack slot plus ability 4, with that slot's on-hit spell on top; or its hardest damage spell, cast from a spell
 * slot (the slot's damage word is the cast level) or between rounds. Top rolls, before armour and resistance. Items' ability
 * 4 is left out (in the shipped data one item has it, +1, on a level-28 monster).
 */
export function monsterTopHit(x: SpawnMonster, spells: ReadonlyMap<number, SpawnSpell>): number {
  return Math.max(0, ...slotTops(x, spells), betweenRoundTop(x, spells));
}

/** Each action slot's top (an attack: its blow plus ability 4 and its on-hit spell; a spell slot: its damage spell). */
function slotTops(x: SpawnMonster, spells: ReadonlyMap<number, SpawnSpell>): number[] {
  const dmg = Array.isArray(x.maxDamage) ? x.maxDamage : [];
  const bonus = (x.abilities ?? []).filter((a) => a.id === MONSTER_DAMAGE_BONUS).reduce((n, a) => n + a.value, 0);
  const onHitLevel = x.minDamage?.[4] ?? 0;
  const out: number[] = [];
  dmg.forEach((d, i) => {
    const type = x.actionTypes?.[i];
    // Attack slots only once the types are known: a spell slot's word is a cast level.
    if (!x.actionTypes || type === 1) {
      const id = x.attackHitSpell?.[i] ?? 0;
      out.push(d + bonus + (id ? Math.max(spellTop(spells, id, 0), spellTop(spells, id, onHitLevel)) : 0));
    } else if (type === 2) out.push(spellTop(spells, x.accuracy?.[i] ?? 0, d));
  });
  return out;
}

/** The hardest between-round spell (engine `castMonsterBetweenRounds`: one a round, after the action loop). */
function betweenRoundTop(x: SpawnMonster, spells: ReadonlyMap<number, SpawnSpell>): number {
  return Math.max(0, ...(x.spells ?? []).map((id, i) => (id ? spellTop(spells, id, x.spellCastLevels?.[i] ?? 0) : 0)));
}

/** The monster round's action loop: at most six picks (engine combat/autocombat.ts `MAX_COMBAT_ITERATIONS`, `_ATTACK_MONSTER_USER`). */
const ROUND_ACTIONS = 6;

/**
 * What a monster can deal in one round, split by what lowers it (SYS-platform-beta/lethal-warning-ignores-death-hp). `e`: the
 * round's energy; `s`: each action slot that hurts, [energy cost, blow, resisted spell damage, other spell damage]; `b`: the
 * between-round spells that hurt, [resisted, other]. Every figure is a top roll. `t`: the most energy a later round of a fight
 * can start with, when the energy left over buys more than `e` does (`roundStarts`).
 */
export interface RoundDeals {
  e?: number;
  t?: number;
  s: [cost: number, blow: number, resisted: number, flat: number][];
  b?: [resisted: number, flat: number][];
  /**
   * The odds behind `s` and `b`, in the same order, for a knock-out (`knockOutChance`). Absent: the data has no thresholds.
   * `w`: per slot of `s`, what its blow's spell takes from the character while it lasts (0 = nothing).
   */
  o?: { s: SlotOdds[]; b?: CastOdds[]; e?: RoundStart[]; w?: (Weaken | 0)[] };
}

/** The energy a round starts with, and its share of a fight's rounds. */
export type RoundStart = [energy: number, share: number];
/**
 * A spell's low rolls [cut by magic resistance, not cut], its save (`SpawnSpell.typeOfResists`), and its kind of attack plus
 * one when the character's resistance to that kind cuts its roll (`resistKind`), else 0.
 */
type CastLow = [resisted: number, flat: number, save: number, kind: number];
/**
 * What a blow's spell takes from the character while it lasts, each 0 or less: armour (ability 2), damage resistance in
 * tenths (7) and in percent (99), magic resistance (36) and dodging (34), as the engine adds them (combat/fighter.ts
 * `buildPlayerFighter` words [1], [3] and [10]; player/formulas.ts `spellAccuracy`). The spell's number tells one spell from
 * another: a spell still on the character is not added twice.
 */
export type Weaken = [spell: number, ac: number, drTenths: number, drPercent: number, magicRes: number, dodge: number];
/** An action slot: the percent of picks it takes, its accuracy (a blow) or cast chance (a spell), its lowest blow, its spell's lows. */
export type SlotOdds = [pick: number, sure: number, blow: number, ...CastLow];
/** A between-round spell: the percent of rounds it is cast in, and its lows. */
export type CastOdds = [pick: number, ...CastLow];

/** The character a round is judged for: what `st` prints of it, ability 51, and the server's death HP. */
export interface LethalWho {
  maxHp: number;
  dr?: number;
  magicRes?: number;
  antiMagic?: boolean;
  /** The armour `st` prints: it only lowers the chance to be hit, so it counts for a knock-out and never for a kill. */
  ac?: number;
  /** Its dodging (engine combat/fighter.ts word [10]); like armour, for a knock-out only. Absent = not known, counted as none. */
  dodge?: number;
  /**
   * Its resistance to each kind of attack, in percent, by the spell's kind (`SpawnSpell.typeOfAttack`; engine
   * combat/monsterHitSpell.ts `RESIST_BY_ATTACK_TYPE` names the ability behind each). Absent = not known, counted as none.
   */
  resist?: Readonly<Record<number, number>>;
  /** The HP it dies at (DEATHHP in force, 0 or less); absent = 0. */
  deathHp?: number;
  /**
   * Its reputation word leaves room for 40 or more evil points (`alignment.ts` `mayBeEvil`: an evil word, or the lawful word that
   * may hide one), so the guards that attack such a character count; absent = it doesn't, or isn't known.
   */
  evil?: true;
  /** Its word says 40 or more evil points for sure (`surelyEvil`), so the monsters that spare such a character (`sparesEvil`) don't count. */
  spared?: true;
}

/** An area spell's damage is a signed 16-bit product, (100 - resistance) x damage, before the divide: above this it wraps below 0. */
const AREA_TOP = 327;
/** Attack types with a resistance of their own (engine combat/monsterHitSpell.ts `RESIST_BY_ATTACK_TYPE`). */
const RESISTED_TYPES = new Set([0, 1, 2, 3, 5, 6]);
/** Spell targets that cast at the one character; every other target is the area path (engine `castMonsterSpellByNumber`). */
const ONE_TARGET = new Set([0, 2, 6, 8]);

/**
 * A spell's top damage at once (its lowest with `low`), at `level`: [cut by magic resistance (ability 17), not cut (1, and 8 which drains)]. A spell
 * with a duration puts 1 and 8 on the character to work later, so they are no part of the round (engine monsterHitSpell.ts).
 */
function spellDeals(spells: ReadonlyMap<number, SpawnSpell>, id: number, level: number, low = false): [resisted: number, flat: number] {
  const s = spells.get(id);
  if (!s) return [0, 0];
  const roll = spellRoll(s, level, low);
  const wraps = s.target !== undefined && !ONE_TARGET.has(s.target) && (s.spellType ?? 0) <= 2 && RESISTED_TYPES.has(s.typeOfAttack ?? -1);
  let resisted = 0, flat = 0;
  for (const a of s.abilities) {
    const top = Math.max(0, a.value || roll);
    const power = wraps ? Math.min(top, AREA_TOP) : top;
    if (a.id === 17) resisted += power;
    else if ((a.id === 1 || a.id === 8) && !s.duration) flat += power;
  }
  return [resisted, flat];
}

// cap: guard the energy a monster carries over is followed for a ten-round fight; a share of it drifts for hundreds of rounds more
const FIGHT_ROUNDS = 10;

/**
 * The energy a fight's rounds start with: what a round leaves unspent joins the next one's (engine `_ENERGY_UPDATE_MONSTER`), so a
 * 666 blow on 1000 energy lands once, then twice. Each start is written as the dearest run of picks it pays for, so two
 * energies that buy the same are one. Every slot counts, hurting or not: they all spend. The slots' own rules are `knockOutChance`'s.
 */
export function roundStarts(x: SpawnMonster, picks: readonly number[]): RoundStart[] {
  const full = x.maxEnergy ?? 0;
  const slots = picks.map((p, i) => {
    const cost = x.energyCost?.[i] ?? 0, type = x.actionTypes?.[i] ?? 1;
    const half = type === 2 && cost ? Math.max(Math.trunc(cost / 2), 1) : cost;
    return { p, cost, type, half, cast: Math.max(0, Math.min(1, (x.minDamage?.[i] ?? 0) / 100)) };
  }).filter((s) => s.p > 0 && s.type !== 3);
  let sums = new Set([0]);
  for (let n = 0; n < ROUND_ACTIONS; n++) {
    const more = new Set(sums);
    for (const v of sums) for (const s of slots) for (const c of [s.cost, s.half]) if (v + c < 2 * full) more.add(v + c);
    sums = more;
  }
  const paid = [...sums];
  const buys = (e: number) => Math.max(0, ...paid.filter((v) => v <= e));
  const share = new Map<number, number>();
  const put = (m: Map<number, number>, k: number, w: number) => { if (w > 0) m.set(k, (m.get(k) ?? 0) + w); };
  let starts = new Map<number, number>([[full, 1]]);
  for (let round = 0; round < FIGHT_ROUNDS; round++) {
    const left = new Map<number, number>();
    let going = starts;
    for (const [e, w] of starts) put(share, buys(e), w / FIGHT_ROUNDS);
    for (let n = 0; n < ROUND_ACTIONS; n++) {
      const next = new Map<number, number>();
      for (const [e, w] of going) {
        let idle = 1;
        for (const s of slots) {
          const p = w * s.p;
          idle -= s.p;
          if (s.type === 2) {
            if (e < s.cost) put(next, e, p);
            else {
              put(next, e - s.cost, p * s.cast);
              put(next, e - s.half, p * (1 - s.cast));
            }
          } else if (e < s.cost) put(left, e, p);
          else put(e - s.cost < s.cost ? left : next, e - s.cost, p);
        }
        if (idle > 1e-9) put(next, e, w * idle);
      }
      going = next;
    }
    for (const [e, w] of going) put(left, e, w);
    starts = new Map();
    for (const [e, w] of left) put(starts, e < full ? e + full : full, w);
  }
  return [...share].sort((a, b) => a[0] - b[0]).map(([e, w]) => [e, Math.round(w * 1e4) / 1e4]);
}

/** A spell's top roll at `level`, or its lowest with `low` (engine monsterHitSpell.ts `magnitudeRoll`). */
function spellRoll(s: SpawnSpell, level: number, low: boolean): number {
  const high = s.max + (s.lvlsMaxIncr ? Math.trunc((level * s.maxIncrease) / s.lvlsMaxIncr) : 0);
  return low ? Math.min(high, (s.min ?? 0) + (s.lvlsMinIncr ? Math.trunc((level * (s.minIncrease ?? 0)) / s.lvlsMinIncr) : 0)) : high;
}

/**
 * `CastLow`'s kind: the spell's kind of attack plus one when the character's resistance to it cuts the damage, else 0. The
 * engine cuts the roll, never an ability's own fixed value (monsterHitSpell.ts `castCore`: `mag`, and `power = a.value` when
 * that is not 0), so a spell with a fixed damage value counts as not cut: the odds then err on the high side.
 */
function resistKind(s: SpawnSpell | undefined): number {
  if (!s || (s.spellType ?? 0) > 2 || !RESISTED_TYPES.has(s.typeOfAttack ?? -1)) return 0;
  const hurts = s.abilities.filter((a) => a.id === 17 || ((a.id === 1 || a.id === DRAIN_ABILITY) && !s.duration));
  return hurts.length && hurts.every((a) => !a.value) ? s.typeOfAttack! + 1 : 0;
}

/**
 * A spell's roll after the character's resistance to its kind of attack, which comes before magic resistance (engine
 * monsterHitSpell.ts `castCore`: `(100 - resistance) * r / 100`). A resistance past 100 is taken as all of it.
 */
export function kindCut(v: number, kind: number | undefined, who: Pick<LethalWho, "resist">): number {
  const r = kind ? (who.resist?.[kind - 1] ?? 0) : 0;
  return r ? Math.max(0, Math.trunc(((100 - r) * v) / 100)) : v;
}

/** Where each weakening ability sits in `Weaken`. */
const WEAKENS: Readonly<Record<number, number>> = { 2: 1, 7: 2, 99: 3, 36: 4, 34: 5 };
// cap: guard a monster's blows carry at most this many different weakening spells in the odds (the shipped data has one a monster); more would double the work each
const WEAKEN_SPELLS = 3;

/**
 * `Weaken` of a blow's spell: only a spell with a duration is put on the character (engine `castCore` `add`), each ability at
 * its own value or else the spell's lowest roll. What raises a figure is left out, and so are the six stat drains (44-49),
 * whose effect needs the character's stats.
 */
function weakening(spells: ReadonlyMap<number, SpawnSpell>, id: number, level: number): Weaken | 0 {
  const s = spells.get(id);
  if (!s || !s.duration) return 0;
  const out: Weaken = [id, 0, 0, 0, 0, 0];
  for (const a of s.abilities) {
    const at = WEAKENS[a.id];
    const power = a.value || spellRoll(s, level, true);
    if (at && power < 0) out[at] = out[at]! + power;
  }
  return out.some((v, i) => i > 0 && v < 0) ? out : 0;
}

/** The character under a weakening spell (`Weaken`); the printed damage resistance is whole, so its tenths are not known. */
export function weakened(who: LethalWho, [, ac, drTenths, drPercent, magicRes, dodge]: Weaken): LethalWho {
  return {
    ...who,
    ac: (who.ac ?? 0) + ac,
    dr: Math.trunc((((who.dr ?? 0) * 10 + drTenths) * (100 + drPercent)) / 1000),
    ...(who.magicRes !== undefined ? { magicRes: who.magicRes + magicRes } : {}),
    dodge: (who.dodge ?? 0) + dodge,
  };
}

/** Spell targets the monster casts at itself between rounds: they do the character nothing (engine `castMonsterSpellByNumber`). */
const SELF_TARGET = new Set([1, 2, 4]);
/** The level a spell outside the action slots is cast at: its own level word for an area spell, 0 at the one character (engine `castCore`). */
const offSlotLevel = (spells: ReadonlyMap<number, SpawnSpell>, id: number, level: number, one: ReadonlySet<number> = ONE_TARGET): number => (one.has(spells.get(id)?.target ?? 0) ? 0 : level);
/** Between rounds only these go to the one character; 6 goes to the room (engine `castMonsterSpellByNumber`). */
const ONE_BETWEEN = new Set([0, 8]);

/** `RoundDeals` of a monster; null when nothing it does hurts. */
export function roundDeals(x: SpawnMonster, spells: ReadonlyMap<number, SpawnSpell>): RoundDeals | null {
  const bonus = (x.abilities ?? []).filter((a) => a.id === MONSTER_DAMAGE_BONUS).reduce((n, a) => n + a.value, 0);
  const onHitLevel = x.minDamage?.[4] ?? 0;
  const ability = (id: number) => (x.abilities ?? []).filter((a) => a.id === id).reduce((n, a) => n + a.value, 0);
  // An attack slot's accuracy rises with abilities 22, 105 and 106 (engine combat/fighter.ts `buildMonsterFighter`).
  const aim = ability(22) + ability(105) + ability(106);
  const lows = (id: number, level: number): CastLow => [...spellDeals(spells, id, level, true), spells.get(id)?.typeOfResists ?? 0, resistKind(spells.get(id))];
  const weak: (Weaken | 0)[] = [];
  // Each threshold's share of the draws 0-99 above the one before it.
  const share = (t: readonly number[] | undefined, i: number) => Math.max(0, Math.min(100, t?.[i] ?? 0) - Math.max(0, ...(t ?? []).slice(0, i)));
  const so: SlotOdds[] = [], bo: CastOdds[] = [];
  const s: RoundDeals["s"] = [];
  (Array.isArray(x.maxDamage) ? x.maxDamage : []).forEach((d: number, i: number) => {
    const type = x.actionTypes?.[i];
    const cost = x.energyCost?.[i] ?? 0;
    if (!x.actionTypes || type === 1) {
      const id = x.attackHitSpell?.[i] ?? 0;
      const level = offSlotLevel(spells, id, onHitLevel);
      if (d + bonus > 0) {
        s.push([cost, d + bonus, ...spellDeals(spells, id, level)]);
        so.push([share(x.actionThresholds, i), (x.accuracy?.[i] ?? 0) + aim, Math.min(d, x.minDamage?.[i] ?? 0) + bonus, ...lows(id, level)]);
        weak.push(weakening(spells, id, level));
      }
    } else if (type === 2) {
      const [resisted, flat] = spellDeals(spells, x.accuracy?.[i] ?? 0, d);
      if (resisted + flat > 0) {
        s.push([cost, 0, resisted, flat]);
        so.push([share(x.actionThresholds, i), x.minDamage?.[i] ?? 0, 0, ...lows(x.accuracy?.[i] ?? 0, d)]);
        weak.push(0);
      }
    }
  });
  const b = (x.spells ?? []).flatMap((id, i) => {
    if (!id || SELF_TARGET.has(spells.get(id)?.target ?? 0)) return [];
    const level = offSlotLevel(spells, id, x.spellCastLevels?.[i] ?? 0, ONE_BETWEEN);
    const deals = spellDeals(spells, id, level);
    if (deals[0] + deals[1] <= 0) return [];
    bo.push([share(x.spellAccuracy?.map((t) => t % 256), i), ...lows(id, level)]);
    return [deals];
  });
  if (!s.length && !b.length) return null;
  const paid = x.maxEnergy !== undefined && !!x.energyCost;
  const starts = paid && x.actionThresholds ? roundStarts(x, x.actionThresholds.map((_, i) => share(x.actionThresholds, i) / 100)) : [];
  const most = starts.at(-1)?.[0] ?? 0;
  return { ...(paid ? { e: x.maxEnergy } : {}), ...(paid && most > x.maxEnergy! ? { t: most } : {}), s, ...(b.length ? { b } : {}),
    ...(x.actionThresholds ? { o: { s: so, ...(bo.length ? { b: bo } : {}), ...(starts.length ? { e: starts } : {}), ...(weak.some(Boolean) ? { w: weak } : {}) } } : {}) };
}

/** A spell's damage after magic resistance: the engine's `resistedDamage` (combat/monsterHitSpell.ts), under 50 halving it too. */
export function resistedDamage(power: number, magicRes: number, antiMagic: boolean): number {
  const m = magicRes & 0xffff;
  const cut = antiMagic ? Math.min(m >> 1, 75) : Math.min(((m - 50) & 0xffff) >> 1, 50);
  if (cut !== 0) return power - Math.trunc((power * cut) / 100);
  return antiMagic ? power : power + Math.trunc((power * (50 - m)) / 100);
}

/**
 * The most one round can deal to `who` (`SYS-platform-beta/nav-route-lake-squid-lethal`, ADR-0021's fourth reveal
 * exception): up to six action picks, each paying its slot's energy cost from the round's energy, what an earlier round left
 * over included (engine combat/autocombat.ts: no pick the energy left can't pay), every one at its slot's top, then the hardest between-round
 * spell. Each blow loses the damage resistance (a blow it stops casts no on-hit spell), each spell what magic resistance
 * cuts. A character knocked out on the way is still swung at: the round ends only at a kill. Without the energy words the
 * six picks are taken as paid. What only lowers the chance to be hit (armour, dodging) changes nothing here; a resistance
 * to the spell's kind of attack does (`kindCut`, read from `RoundDeals.o`). A blow's weakening spell is not counted.
 */
export function topRoundAgainst(x: RoundDeals, who: Omit<LethalWho, "maxHp"> = {}): number {
  const spell = (resisted: number, flat: number, kind?: number) => {
    const r = kindCut(resisted, kind, who);
    return (r && who.magicRes !== undefined ? resistedDamage(r, who.magicRes, !!who.antiMagic) : r) + kindCut(flat, kind, who);
  };
  const slots = x.s.flatMap(([cost, blow, resisted, flat], i) => {
    const hit = blow - (who.dr ?? 0);
    const cast = spell(resisted, flat, x.o?.s[i]?.[6]);
    const top = blow > 0 ? (hit < 1 ? 0 : hit + cast) : cast;
    return top > 0 ? [{ top, cost }] : [];
  });
  // best[e]: the most `n` picks can deal with `e` energy left to spend, n = 1..6 (a small bounded knapsack).
  let actions = 0;
  if (x.e === undefined) actions = ROUND_ACTIONS * Math.max(0, ...slots.map((s) => s.top));
  else {
    let best = new Map<number, number>([[x.t ?? x.e, 0]]);
    for (let n = 0; n < ROUND_ACTIONS; n++) {
      const next = new Map<number, number>();
      for (const [left, dealt] of best) {
        for (const s of slots) {
          if (left < s.cost) continue;
          const k = left - s.cost;
          next.set(k, Math.max(next.get(k) ?? 0, dealt + s.top));
        }
      }
      if (next.size === 0) break;
      for (const v of next.values()) actions = Math.max(actions, v);
      best = next;
    }
  }
  return actions + Math.max(0, ...(x.b ?? []).map(([resisted, flat], i) => spell(resisted, flat, x.o?.b?.[i]?.[4])));
}

/** A blow's chance to land, in percent of draws (engine combat/formulas.ts `hitChance`, drawn 1-99). */
export function blowLands(accuracy: number, ac: number): number {
  const t = Math.floor((accuracy * accuracy) / 140);
  const window = t < 1 ? 10 : Math.max(10, Math.min(99, 100 - Math.floor((ac * ac) / t)));
  return (window - 1) / 99;
}

/** The chance a blow that lands is dodged (engine combat/formulas.ts `dodgeChance`, an ordinary blow; drawn 0-99 in combat/resolve.ts). */
export function blowDodged(dodge: number, accuracy: number): number {
  if (dodge <= 0 || accuracy < 9) return 0;
  return Math.min(95, Math.floor((dodge * 10) / Math.max(1, Math.floor(accuracy / 8)))) / 100;
}

/** `p` with a roll of `lo`..`hi` added, each as likely, times `w`, added into `into`; the last place holds "that much or more". */
function addRoll(into: Float64Array, p: Float64Array, lo: number, hi: number, w: number): void {
  const last = p.length - 1, n = hi - lo + 1;
  // run = the sum of p[k - hi .. k - lo], slid along k.
  let run = 0, all = 0, below = 0;
  for (let k = 0; k <= last; k++) all += p[k]!;
  for (let k = 0; k < last; k++) {
    if (k - lo >= 0) run += p[k - lo]!;
    if (k - hi - 1 >= 0) run -= p[k - hi - 1]!;
    const v = (run * w) / n;
    into[k] = into[k]! + v;
    below += v;
  }
  into[last] = into[last]! + Math.max(0, all * w - below);
}

/**
 * The chance one round takes `who` from full HP to 0 or below (SYS-platform-beta/lethal-warning-ignores-death-hp, ADR-0021
 * "Knock-outs too"), by the engine's own round (combat/autocombat.ts `resolveMonsterRound`): six picks at each slot's odds; a blow
 * lands by accuracy against armour and pays its energy either way; a slot spell is cast at its chance, pays half when it
 * misses, and may be saved against; then one between-round spell at its odds. Never shown: it only decides whether the
 * warning names the room. Dodging (`blowDodged`) and the resistances to one kind of attack (`kindCut`) count when `who` gives
 * them, and a blow's spell that weakens the character counts for the blows after it (`Weaken`,
 * `SYS-platform-beta/round-odds-left-out`). Not counted: the energy of a slot that does no damage (the true odds are lower),
 * a blow's spell that drains a stat and an item that stops a spell. 0 without `RoundDeals.o`. Held to the engine by web-client `headless/scenario/knockOut.scenario.test.ts`.
 */
export function knockOutChance(x: RoundDeals, who: LethalWho): number {
  if (!x.o || !(who.maxHp > 0)) return 0;
  const last = who.maxHp;
  const cut = (me: LethalWho, v: number, kind: number) => {
    const r = kindCut(v, kind, me);
    return r && me.magicRes !== undefined ? resistedDamage(r, me.magicRes, !!me.antiMagic) : r;
  };
  const saved = (me: LethalWho, kind: number) => (kind === 2 || (kind === 1 && me.antiMagic) ? Math.max(0, Math.min((me.magicRes ?? 0) >> 1, 97)) / 99 : 0);
  const range = (me: LethalWho, low: readonly [number, number], top: readonly [number, number], kind: number) => {
    const hi = cut(me, top[0], kind) + kindCut(top[1], kind, me);
    return [Math.max(0, Math.min(hi, cut(me, low[0], kind) + kindCut(low[1], kind, me))), hi] as const;
  };
  // The blows' weakening spells, a bit each; states[mask] = the character with those spells on it.
  const weak = x.o.w ?? [];
  const ids = [...new Set(weak.flatMap((w) => (w ? [w[0]] : [])))].slice(0, WEAKEN_SPELLS);
  const states = Array.from({ length: 1 << ids.length }, (_, mask) =>
    ids.reduce((me, id, k) => (mask & (1 << k) ? weakened(me, weak.find((w) => w && w[0] === id) as Weaken) : me), who));
  const fresh = () => new Float64Array(last + 1);
  const done = states.map(fresh); // rounds whose swings are over: a blow the energy can't pay for ends them
  // A fight's rounds together: each start energy at its share (`roundStarts`).
  let going = states.map((_, mask) => new Map<number, Float64Array>(mask ? [] : (x.o!.e ?? [[x.e ?? 0, 1]]).map(([e, share]) => {
    const p = fresh();
    p[0] = share;
    return [e, p];
  })));
  const at = (m: Map<number, Float64Array>, e: number) => m.get(e) ?? m.set(e, fresh()).get(e)!;
  const keep = (into: Float64Array, p: Float64Array, w: number) => { if (w > 0) for (let k = 0; k <= last; k++) into[k] = into[k]! + p[k]! * w; };
  for (let n = 0; n < ROUND_ACTIONS && going.some((m) => m.size); n++) {
    const next = states.map(() => new Map<number, Float64Array>());
    going.forEach((byEnergy, mask) => {
      const me = states[mask]!;
      for (const [left, p] of byEnergy) {
        let idle = 1;
        x.s.forEach(([cost, blow, resisted, flat], i) => {
          const [pick, sure, lowBlow, lowRes, lowFlat, save, kind = 0] = x.o!.s[i]!;
          const w = pick / 100;
          if (!w) return;
          idle -= w;
          const pays = x.e !== undefined;
          const short = pays && left < cost;
          if (blow > 0) {
            if (short) return keep(done[mask]!, p, w);
            // With less left than the blow cost, the round's swings end there.
            const e = pays ? left - cost : 0;
            const spot = (m: number) => (pays && e < cost ? done[m]! : at(next[m]!, e));
            const to = spot(mask);
            const lands = blowLands(sure, me.ac ?? 0) * (1 - blowDodged(me.dodge ?? 0, sure));
            keep(to, p, w * (1 - lands));
            const dr = me.dr ?? 0;
            const lo = lowBlow - dr, hi = blow - dr;
            const none = Math.min(hi, 0) - lo + 1; // the rolls damage resistance stops whole
            const all = hi - lo + 1;
            if (none > 0) keep(to, p, (w * lands * none) / all);
            if (hi < 1) return;
            const hit = w * lands * (none > 0 ? (all - none) / all : 1);
            const [sLo, sHi] = range(me, [lowRes, lowFlat], [resisted, flat], kind);
            // The spell's weakening goes on with the spell: the blows after it meet the weaker character.
            const k = weak[i] ? ids.indexOf(weak[i][0]) : -1;
            if (!sHi && k < 0) return addRoll(to, p, Math.max(1, lo), hi, hit);
            const struck = fresh();
            addRoll(struck, p, Math.max(1, lo), hi, hit);
            const stopped = saved(me, save);
            keep(to, struck, stopped);
            const after = k < 0 ? to : spot(mask | (1 << k));
            return sHi ? addRoll(after, struck, sLo, sHi, 1 - stopped) : keep(after, struck, 1 - stopped);
          }
          if (short) return keep(at(next[mask]!, left), p, w);
          const cast = Math.max(0, Math.min(1, sure / 100)) * (1 - saved(me, save));
          const half = pays && cost ? left - Math.max(Math.trunc(cost / 2), 1) : left;
          keep(at(next[mask]!, half), p, w * (1 - cast));
          const [lo, hi] = range(me, [lowRes, lowFlat], [resisted, flat], kind);
          addRoll(at(next[mask]!, pays ? left - cost : 0), p, lo, hi, w * cast);
        });
        keep(at(next[mask]!, left), p, idle);
      }
    });
    going = next;
  }
  let out = 0;
  states.forEach((me, mask) => {
    const over = done[mask]!;
    for (const p of going[mask]!.values()) keep(over, p, 1);
    out += over[last]!;
    (x.b ?? []).forEach(([resisted, flat], i) => {
      const [pick, lowRes, lowFlat, save, kind = 0] = x.o!.b![i]!;
      const w = (pick / 100) * (1 - saved(me, save));
      if (!w) return;
      const after = fresh();
      const [lo, hi] = range(me, [lowRes, lowFlat], [resisted, flat], kind);
      addRoll(after, over, lo, hi, w);
      out += after[last]! - w * over[last]!;
    });
  });
  return out < 1e-9 ? 0 : out; // what rounding leaves of no chance at all
}

/**
 * What one round takes from `who` on average (`SYS-platform-beta/nav-suggested-deadly-top`): `knockOutChance`'s round, each pick
 * at its mean roll. Not counted: a blow's weakening spell. Undefined without `RoundDeals.o`. Never shown: it only orders the Suggested loops.
 */
export function meanRound(x: RoundDeals, who: Omit<LethalWho, "maxHp">): number | undefined {
  if (!x.o) return undefined;
  const mid = (lowRes: number, lowFlat: number, resisted: number, flat: number, kind: number) => {
    const res = kindCut((lowRes + resisted) / 2, kind, who);
    return (res && who.magicRes !== undefined ? resistedDamage(res, who.magicRes, !!who.antiMagic) : res) + kindCut((lowFlat + flat) / 2, kind, who);
  };
  const saved = (kind: number) => (kind === 2 || (kind === 1 && who.antiMagic) ? Math.max(0, Math.min((who.magicRes ?? 0) >> 1, 97)) / 99 : 0);
  const dr = who.dr ?? 0;
  let dealt = 0;
  // Energy left -> its chance.
  let going = new Map<number, number>(x.o.e ?? [[x.e ?? 0, 1]]);
  for (let n = 0; n < ROUND_ACTIONS && going.size; n++) {
    const next = new Map<number, number>();
    const add = (e: number, p: number) => { if (p > 0) next.set(e, (next.get(e) ?? 0) + p); };
    for (const [left, p] of going) {
      let idle = 1;
      x.s.forEach(([cost, blow, resisted, flat], i) => {
        const [pick, sure, lowBlow, lowRes, lowFlat, save, kind = 0] = x.o!.s[i]!;
        const w = (p * pick) / 100, pays = x.e !== undefined;
        idle -= pick / 100;
        if (blow > 0) {
          if (pays && left < cost) return; // the round's swings end there
          const lo = lowBlow - dr, hi = blow - dr, hurts = hi < 1 ? 0 : Math.min(1, hi / (hi - lo + 1));
          const lands = blowLands(sure, who.ac ?? 0) * (1 - blowDodged(who.dodge ?? 0, sure)) * hurts;
          dealt += w * lands * ((Math.max(1, lo) + hi) / 2 + (1 - saved(save)) * mid(lowRes, lowFlat, resisted, flat, kind));
          if (!pays || left - cost >= cost) add(pays ? left - cost : 0, w);
          return;
        }
        if (pays && left < cost) return add(left, w);
        const cast = Math.max(0, Math.min(1, sure / 100)) * (1 - saved(save));
        dealt += w * cast * mid(lowRes, lowFlat, resisted, flat, kind);
        add(pays ? left - cost : 0, w * cast);
        add(pays && cost ? left - Math.max(Math.trunc(cost / 2), 1) : left, w * (1 - cast));
      });
      add(left, p * Math.max(0, idle));
    }
    going = next;
  }
  (x.b ?? []).forEach(([resisted, flat], i) => {
    const [pick, lowRes, lowFlat, save, kind = 0] = x.o!.b![i]!;
    dealt += (pick / 100) * (1 - saved(save)) * mid(lowRes, lowFlat, resisted, flat, kind);
  });
  return dealt;
}

/**
 * Monster alignments that never attack on sight outside group 5: engine combat/aggro.ts `AGGRO_ALIGN_SKIP` (DLL v2.c
 * 21240-21293, F-126), which the client can't import. The town guardsman (alignment 4) is one.
 */
const CALM_ALIGNMENTS: ReadonlySet<number> = new Set([0, 3, 4]);

/**
 * A monster that never attacks a character with fewer than 40 evil points unless it was attacked or locked on first: engine
 * combat/targetSelect.ts `mayAttack` with no lock, its evil-points branches read for a non-evil character. Group 5 attacks
 * such a character only at alignment 6; any other group attacks unless its alignment is one of `CALM_ALIGNMENTS`. Without
 * the alignment the monster is not calm.
 */
export function calmOnSight(x: Pick<SpawnMonster, "group" | "alignment">): boolean {
  if (x.alignment === undefined) return false;
  return x.group === 5 ? x.alignment !== 6 : CALM_ALIGNMENTS.has(x.alignment);
}

/**
 * A monster calm to other characters that attacks one with 40 or more evil points on sight: engine combat/targetSelect.ts
 * `mayAttack`, group 5 outside alignment 6 (the town's guards). Only the points count, at that one edge.
 */
export function attacksEvil(x: Pick<SpawnMonster, "group" | "alignment">): boolean {
  return x.group === 5 && calmOnSight(x);
}

/**
 * A monster that never attacks a character with 40 or more evil points unless it was attacked or locked on first: engine
 * combat/targetSelect.ts `mayAttack`, alignment 6 in any group (group 5 attacks only below 40; any other group skips 40 and over).
 */
export function sparesEvil(x: Pick<SpawnMonster, "alignment">): boolean {
  return x.alignment === 6;
}

/** Whether a monster of the table leaves this character alone until it is provoked. */
export const leavesAlone = (x: SpawnTable["monsters"][number], who: Pick<LethalWho, "evil" | "spared">): boolean => (!!x.calm && !(x.foe && who.evil)) || (!!x.spare && !!who.spared);

function spawnMonster(x: SpawnMonster, spells: ReadonlyMap<number, SpawnSpell>, byId: ReadonlyMap<number, SpawnMonster>): SpawnTable["monsters"][number] {
  const gang = createGang(x, byId, spells);
  const more = gang.length;
  const moreExp = gang.reduce((t, m) => t + (m.experience !== undefined ? (m.expMulti ?? 1) * m.experience : 0), 0);
  const hit = monsterTopHit(x, spells);
  const deals = roundDeals(x, spells);
  const round = deals ? topRoundAgainst(deals) : 0;
  return {
    id: x.id, name: x.name, charm: x.charmLvl,
    ...(calmOnSight(x) ? { calm: true as const } : {}),
    ...(attacksEvil(x) ? { foe: true as const } : {}),
    ...(sparesEvil(x) ? { spare: true as const } : {}),
    ...(x.experience !== undefined ? { exp: (x.expMulti ?? 1) * x.experience } : {}),
    ...(x.maxHp !== undefined ? { hp: x.maxHp } : {}),
    ...(hit > 0 ? { hit } : {}),
    ...(deals && round > 0 ? { round, deals } : {}),
    ...((x.gameLimit ?? 0) > 0 ? { lim: x.gameLimit } : {}),
    ...(x.gameLimit === 1 && (x.regenTime ?? 0) > 0 ? { regen: x.regenTime } : {}),
    ...(more > 0 ? { more } : {}),
    ...(moreExp > 0 ? { moreExp } : {}),
  };
}

/**
 * The rooms where a monster that attacks on sight can kill this character in one round, from the spawn table: `map:room` ->
 * that monster's name (the hardest-hitting one). A kill takes the character from full HP to the server's death HP (`deathHp`,
 * vanilla -200), not to 0, where it is only knocked out (SYS-platform-beta/lethal-warning-ignores-death-hp). Any chance at all
 * counts: top rolls, after its damage resistance and magic resistance (`topRoundAgainst`). ADR-0021's fourth reveal exception
 * (owner 2026-12-09, narrowed owner s775 "Warn only", `SYS-platform-beta/nav-route-lake-squid-lethal`): Travel never routes round
 * these rooms; the walk note warns of each one on the route; nothing else about them is shown. A monster calm to this character (`leavesAlone`) leaves the room off,
 * and so does one that can't be in it (`roundRisk`).
 */
export function lethalRooms(table: DangerTable, who: LethalWho): Map<string, string> {
  const out = new Map<string, string>();
  if (!(who.maxHp > 0)) return out;
  const deadly = killingRounds(table, who);
  forRooms(table, (m) => {
    let top = -1;
    for (const i of m) if (deadly[i] && (top < 0 || deadly[i]! > deadly[top]!)) top = i;
    return top < 0 ? null : table.monsters[top]!.name;
  }, (room, name) => out.set(room, name));
  return out;
}

/** Per monster of the table, the round that can kill this character, 0 where none can (`lethalRooms`). */
function killingRounds(table: DangerTable, who: LethalWho): number[] {
  const need = who.maxHp - Math.min(0, who.deathHp ?? 0);
  // `round` is the ceiling unless damage resistance is below 0 (it then adds), so most monsters need no closer look.
  const ceiling = (who.dr ?? 0) >= 0;
  return table.monsters.map((x) => {
    if (!x || leavesAlone(x, who) || !x.round || (ceiling && x.round < need)) return 0;
    const dealt = x.deals ? topRoundAgainst(x.deals, who) : x.round!;
    return dealt >= need ? dealt : 0;
  });
}

/** What the round warning reads of the spawn table. */
type DangerTable = Pick<SpawnTable, "monsters" | "sets" | "rooms" | "risk">;

/** Each room `judge` finds something in, judged once per set: by its `risk` monsters where it has them, else its set's. */
function forRooms<T>(table: DangerTable, judge: (m: readonly number[]) => T | null, found: (room: string, what: T) => void): void {
  const sets = table.sets.map((set) => judge(set.m));
  for (const [room, si] of Object.entries(table.rooms)) {
    const what = sets[si];
    if (what !== null && what !== undefined && !table.risk?.[room]) found(room, what);
  }
  for (const [room, m] of Object.entries(table.risk ?? {})) {
    const what = judge(m);
    if (what !== null) found(room, what);
  }
}

/** What one round of a room's monster can do to the character at worst: kill it, or only knock it out. */
export type RoundDanger = "kill" | "knockout";

// cap: guard a knock-out warns from 1 round in 100; rarer ones would put the warning on rooms it hardly ever happens in (main s838)
const KNOCK_OUT_FROM = 0.01;

/** The monsters (world numbers) that can kill a character in one round, and those that can only knock it out; what a member tells its leader (ADR-0032, `deadly`). */
export type { DeadlyMonsters };

/**
 * What was judged last, per table: a plan asks again for every entry, the odds take some milliseconds, and the clients of a
 * party can run in one process. `who`: a character's monsters. `rooms`: the rooms of everyone's monsters together.
 */
const dangerCache = new WeakMap<object, { who: Map<string, Judged>; rooms: Map<string, ReadonlyMap<string, RoundDanger>> }>();
const KEPT_WHO = 16; // cap: engineering characters judged per table, two short lists each
const KEPT_ROOMS = 4; // cap: engineering room maps per table, up to some twenty thousand rooms each

/** `kept[key]`, made when it isn't there; past `most`, the one used longest ago goes. */
function keep<T>(kept: Map<string, T>, key: string, most: number, make: () => T): T {
  const value = kept.get(key) ?? make();
  kept.delete(key);
  kept.set(key, value);
  if (kept.size > most) kept.delete(kept.keys().next().value!);
  return value;
}

const cacheOf = (table: DangerTable) => {
  let had = dangerCache.get(table);
  if (!had) dangerCache.set(table, (had = { who: new Map(), rooms: new Map() }));
  return had;
};

/** Per monster of the table, what its round can do to this character; and the same as the two lists of world numbers. */
interface Judged { of: readonly (RoundDanger | undefined)[]; list: DeadlyMonsters }

/**
 * Everything a character is judged by, as one string: a runner compares it with its last before it asks again. One process holds a
 * hundred runners, far past `KEPT_WHO`, so what stops them from judging on every state change is their own memory, not this one.
 */
export const whoMark = (who: LethalWho): string => JSON.stringify([who.maxHp, who.dr, who.magicRes, who.antiMagic, who.ac, who.deathHp, who.evil, who.spared]);

function judge(table: DangerTable, who: LethalWho): Judged {
  return keep(cacheOf(table).who, whoMark(who), KEPT_WHO, () => {
    const ceiling = (who.dr ?? 0) >= 0;
    const kills = who.maxHp > 0 ? killingRounds(table, who) : [];
    const of = table.monsters.map((x, i): RoundDanger | undefined =>
      kills[i] ? "kill"
        : who.maxHp > 0 && !!x?.deals && !leavesAlone(x, who) && !!x.round && !(ceiling && x.round < who.maxHp)
          && topRoundAgainst(x.deals, who) >= who.maxHp && knockOutChance(x.deals, who) >= KNOCK_OUT_FROM ? "knockout" : undefined);
    const ids = (d: RoundDanger) => table.monsters.flatMap((x, i) => (of[i] === d && x.id !== undefined ? [x.id] : []));
    return { of, list: { kill: ids("kill"), knockout: ids("knockout") } };
  });
}

/** The monsters that attack this character on sight and can kill it in one round, or only knock it out (`roundDangers`). */
export const deadlyMonsters = (table: DangerTable, who: LethalWho): DeadlyMonsters => judge(table, who).list;

/**
 * The rooms Travel warns of, and which of the two each is (ADR-0021's fourth exception and "Knock-outs too"): "kill" for
 * `lethalRooms` (any chance at all), "knockout" where a monster that attacks on sight takes the character from full HP to 0 or
 * below in at least `KNOCK_OUT_FROM` of its rounds (`knockOutChance`). Neither the monster nor the odds leave here.
 *
 * `party` (way-round-every-trip, ADR-0032 amendment owner s851): the lists a leader's members sent. A room is then the worst it is
 * for anyone, and nothing tells for whom. (`dangerMark` tells a change.)
 */
export function roundDangers(table: DangerTable, who: LethalWho, party: readonly DeadlyMonsters[] = []): ReadonlyMap<string, RoundDanger> {
  const mark = dangerMark(table, who, party);
  return keep(cacheOf(table).rooms, mark, KEPT_ROOMS, () => {
    const rooms = new Map<string, RoundDanger>();
    const worst = (m: readonly number[]) => (m.some((i) => mark[i] === "2") ? "kill" : m.some((i) => mark[i] === "1") ? "knockout" : null);
    forRooms(table, worst, (room, danger) => rooms.set(room, danger));
    return rooms;
  });
}

/**
 * What `roundDangers` says of each monster of the table, a letter each: 2 kills, 1 knocks out, 0 neither. The same mark means the same
 * rooms, so a caller can tell a change without the room map being built (a millisecond against four) or kept.
 */
export function dangerMark(table: DangerTable, who: LethalWho, party: readonly DeadlyMonsters[] = []): string {
  const own = judge(table, who).of;
  const worst = new Map<number, RoundDanger>();
  for (const l of party) for (const id of l.knockout) worst.set(id, "knockout");
  for (const l of party) for (const id of l.kill) worst.set(id, "kill");
  return table.monsters.map((x, i) => {
    const theirs = x?.id === undefined ? undefined : worst.get(x.id);
    const d = own[i] === "kill" ? "kill" : theirs ?? own[i];
    return d === "kill" ? "2" : d ? "1" : "0";
  }).join("");
}

/** A random spawn's candidate walk (engine `world/respawn.ts` `selectMonster`): of genrdn(1,100), drawn as 1-99. */
const PICK_ODDS = 29 / 99;
const STOP_ODDS = 1 / 99;

/**
 * Each of `n` candidates' share of a room's random spawns, in candidate order (`selectMonster`, `_GENERATE_MONSTER`): the
 * first is taken with no draw; each later one draws once, replacing the pick at 29/99 and ending the walk at 1/99. A
 * candidate ends up the pick when it was reached and taken, then none after it was taken before the walk ended. So the last
 * candidates spawn most (`SYS-platform-beta/nav-loop-family-level-reach`, s574). A game-limit monster's share is an upper
 * bound: a pick at its cap spawns nothing.
 */
export function pickShares(n: number): number[] {
  const go = 1 - PICK_ODDS - STOP_ODDS;
  // No later candidate taken across `m` more steps: each either stops the walk, or goes on.
  const keep = (m: number) => {
    let p = go ** m;
    for (let t = 0; t < m; t++) p += go ** t * STOP_ODDS;
    return p;
  };
  return Array.from({ length: n }, (_, k) => (k === 0 ? 1 : (1 - STOP_ODDS) ** (k - 1) * PICK_ODDS) * keep(n - 1 - k));
}

/**
 * `m` and its spawn shares for a room (`SpawnTable.sets[].w`): its random candidates by `pickShares`, in `monqref` order
 * (`physicalOrder`, as the engine sorts). The room's own monster (`permNpc`) is remade whenever it dies, one at a time,
 * so beside random spawns it counts for nothing in the spread (a lair or a unique); alone, it is all of it.
 */
function roomShares(r: SpawnRoom, found: readonly SpawnMonster[]): Map<number, number> {
  const random = found.filter((x) => x.id !== r.permNpc || (r.maxIndex > 0 && x.group === r.monsterType && (r.minIndex === 0 || r.minIndex <= x.index) && x.index <= r.maxIndex));
  const order = (x: SpawnMonster) => x.physicalOrder ?? x.id;
  const sorted = [...random].sort((a, b) => order(a) - order(b) || a.id - b.id);
  const shares = pickShares(sorted.length);
  const out = new Map<number, number>(found.map((x) => [x.id, 0]));
  sorted.forEach((x, i) => out.set(x.id, shares[i]));
  if (sorted.length === 0) for (const x of found) out.set(x.id, 1 / found.length);
  return out;
}

/** The room flag under which no monster lands a round, whoever it is after (engine `world/roomAttributes.ts` `isProtectedRoom`): a bank with its guards. */
const PROTECTED = 1;

/**
 * The monsters the round warning judges a room by, for each room where they are not the ones `SpawnIndex.at` lists
 * (SYS-platform-beta/warning-for-monster-not-there, warning-capped-rooms). Two kinds of room list monsters they never make: one
 * with a `byNumber` makes that monster at every spawn and never draws from its group range, and one that makes nothing at all
 * (`makesSpawns`: the area's cap is 0, or the room is of a type no pass fills). A monster listed there is in the room only when it
 * can walk in or be brought (`monsterReach`): the Magic Shoppe (1:398) was warned of for monster 994, which lives in 17:3067 and
 * never moves; thugs do reach the Slimy Tunnels (1:615), whose own monster is the acid slime. Anything unsure stays listed.
 */
function roundRisk(data: LoopData, index: SpawnIndex): Map<string, SpawnMonster[]> {
  const out = new Map<string, SpawnMonster[]>();
  const keyOf = (r: SpawnRoom) => `${r.mapNumber}:${r.roomNumber}`;
  const strikes = (x: SpawnMonster) => !calmOnSight(x) || attacksEvil(x);
  const rooms = new Map(data.rooms.map((r) => [keyOf(r), r]));
  const unsure: SpawnRoom[] = [];
  for (const r of data.rooms) {
    if (((r.attributes ?? 0) & PROTECTED) !== 0) {
      if (index.nearby(keyOf(r)).some(strikes)) out.set(keyOf(r), []);
    } else if (r.byNumber || !makesSpawns(r, (k) => rooms.get(k))) unsure.push(r);
  }
  if (unsure.length === 0) return out;
  const byId = new Map(data.monsters.map((x) => [x.id, x]));
  const reach = monsterReach(data, index);
  for (const r of unsure) {
    const key = keyOf(r);
    const listed = index.nearby(key);
    // A monster that never strikes first is none of the warning's business, wherever it can be.
    const risk = listed.filter((x) => !strikes(x) || reach.canBe(key, x));
    const own = r.byNumber ? byId.get(r.byNumber) : undefined;
    if (own && !risk.includes(own) && reach.canBe(key, own)) risk.push(own);
    // Said only where it isn't the room's set, which lists what `SpawnIndex.at` does.
    const said = risk.filter(strikes), set = index.at(key).filter(strikes);
    if (said.length !== set.length || said.some((x) => !set.includes(x))) out.set(key, risk);
  }
  return out;
}

export function buildSpawnTable(data: LoopData, areas: ReadonlyMap<string, string>, calibration: LevelCalibration, gates?: ReadonlyMap<string, LoopLevel>): SpawnTable {
  const index = new SpawnIndex(data);
  const spells = new Map((data.spells ?? []).map((sp) => [sp.id, sp]));
  const byId = new Map(data.monsters.map((x) => [x.id, x]));
  const out: SpawnTable = { monsters: [], sets: [], areas: [], rooms: {}, calibration };
  const monsterAt = new Map<number, number>();
  const areaAt = new Map<string, number>();
  const setAt = new Map<string, number>();
  /** The index of the room's area with these monsters in `sets`, added when new. */
  const setOf = (r: SpawnRoom, key: string, found: readonly SpawnMonster[]): number => {
    const shares = roomShares(r, found);
    const pairs = found.map((x) => {
      if (!monsterAt.has(x.id)) monsterAt.set(x.id, out.monsters.push(spawnMonster(x, spells, byId)) - 1);
      return [monsterAt.get(x.id)!, shares.get(x.id) ?? 0] as const;
    }).sort((a, b) => a[0] - b[0]);
    const m = pairs.map((p) => p[0]);
    const w = pairs.map((p) => Math.round(p[1] * 10000) / 10000);
    const area = areas.get(key);
    let a = -1;
    if (area) {
      if (!areaAt.has(area)) areaAt.set(area, out.areas.push(area) - 1);
      a = areaAt.get(area)!;
    }
    const sig = `${a}|${m.join(",")}|${w.join(",")}`;
    if (!setAt.has(sig)) setAt.set(sig, out.sets.push({ m, a, w }) - 1);
    return setAt.get(sig)!;
  };
  for (const r of data.rooms) {
    const key = `${r.mapNumber}:${r.roomNumber}`;
    const listed = index.listed(key);
    if (listed.length === 0) continue;
    const found = index.at(key);
    const si = setOf(r, key, listed);
    if (found.length < listed.length) (out.listed ??= {})[key] = si;
    if (found.length === 0) continue;
    out.rooms[key] = found.length < listed.length ? setOf(r, key, found) : si;
    const gate = gates?.get(key);
    if (gate) (out.gates ??= {})[key] = gate;
    if (r.roomType !== undefined || r.maxRegen !== undefined) (out.supply ??= {})[key] = Math.round(roomSupply(r) * 100) / 100;
    if (r.roomType === 2 || r.roomType === 3) (out.kind ??= {})[key] = r.roomType;
    if (r.roomType === 3 && (r.maxRegen ?? 0) > 1) (out.crowd ??= {})[key] = r.maxRegen!;
    const own = ownRemade(r, byId);
    if (own) (out.own ??= {})[key] = monsterAt.get(own.id)!;
  }
  for (const [key, ids] of roundRisk(data, index)) {
    (out.risk ??= {})[key] = ids.map((x) => {
      if (!monsterAt.has(x.id)) monsterAt.set(x.id, out.monsters.push(spawnMonster(x, spells, byId)) - 1);
      return monsterAt.get(x.id)!;
    });
  }
  const names = new Map(data.monsters.map((x) => [x.id, x.name.toLowerCase()]));
  for (const id of monsterAt.keys()) {
    const x = data.monsters.find((y) => y.id === id);
    const by = names.get(id);
    for (const sid of x ? deathSummons(x, spells) : []) {
      const m = names.get(sid);
      if (m && by && m !== by && !out.summons?.some((s) => s.m === m && s.by === by)) (out.summons ??= []).push({ m, by });
    }
  }
  return out;
}

/**
 * The monsters a monster's death cast brings (engine world/monsterDeath.ts, the cast at level 1; combat/monsterHitSpell.ts):
 * each Summon (ability 12) of an instant spell of a self type (1, 2, 4) or the area type 6, the monster numbered by the
 * ability's value, or by the roll when that is 0: only when the roll can give one number (min = max at
 * level 1), so a monster picked at random is no source. Single-target types (0, 8) do nothing with no player at a death.
 */
export function deathSummons(x: Pick<SpawnMonster, "deathSpellNumber">, spells: ReadonlyMap<number, SpawnSpell>): number[] {
  return [...new Set(lifecycleSummons(x.deathSpellNumber, spells))];
}

/** One monster number for each Summon of a creation or death cast (the same cast: engine world/generate.ts `castLifecycleSpell`). */
function lifecycleSummons(spell: number | undefined, spells: ReadonlyMap<number, SpawnSpell>): number[] {
  const sp = spell ? spells.get(spell) : undefined;
  if (!sp || ![1, 2, 4, 6].includes(sp.target ?? -1) || (sp.duration ?? 0) !== 0) return [];
  const raise = (inc: number | undefined, lvls: number | undefined) => (lvls ? Math.floor((inc ?? 0) / lvls) : 0);
  const lo = (sp.min ?? 0) + raise(sp.minIncrease, sp.lvlsMinIncr);
  const hi = sp.max + raise(sp.maxIncrease, sp.lvlsMaxIncr);
  const rolled = lo === hi && lo > 0 ? lo : 0;
  return sp.abilities.filter((a) => a.id === 12).map((a) => a.value || rolled).filter((v) => v > 0);
}

// cap: safety: a chain of monsters with no limit that bring each other would never end; no gang in the game is this deep
const CREATE_BRINGS_DEPTH = 4;

/**
 * How many further monsters the game makes when it makes this one (`SYS-platform-beta/nav-lap-supply-normal-under`): the
 * spell a new monster casts (engine world/generate.ts `MonsterGenerator.generate`) makes one monster for
 * each of its Summons, in the same room and past the room's limits (`force`), and each of those casts its own before the
 * next Summon runs. The rules of `deathSummons`. A summons is still held to its monster's limit (`gameLimit`, which `force`
 * does not lift): counted here against the gang's own members alone, so one that brings itself brings nothing. One the game
 * holds to one with hours to wait is left out, as a pick of it is (`SpawnTable.monsters[].regen`).
 */
export function createBrings(x: Pick<SpawnMonster, "id" | "createSpellNumber">, byId: ReadonlyMap<number, SpawnMonster>, spells: ReadonlyMap<number, SpawnSpell>): number {
  return createGang(x, byId, spells).length;
}

/** The monsters `createBrings` counts, one entry each: read for the experience a spawn call's whole gang gives (`lapExp`). */
export function createGang(x: Pick<SpawnMonster, "id" | "createSpellNumber">, byId: ReadonlyMap<number, SpawnMonster>, spells: ReadonlyMap<number, SpawnSpell>): SpawnMonster[] {
  const alive = new Map<number, number>([[x.id, 1]]);
  const out: SpawnMonster[] = [];
  const brings = (from: Pick<SpawnMonster, "createSpellNumber">, depth: number): void => {
    if (depth >= CREATE_BRINGS_DEPTH) return;
    for (const id of lifecycleSummons(from.createSpellNumber, spells)) {
      const m = byId.get(id);
      const limit = m?.gameLimit ?? 0;
      if (!m || (limit === 1 && (m.regenTime ?? 0) > 0) || (limit > 0 && (alive.get(id) ?? 0) >= limit)) continue;
      alive.set(id, (alive.get(id) ?? 0) + 1);
      out.push(m);
      brings(m, depth + 1);
    }
  };
  brings(x, 0);
  return out;
}

export interface CatalogItem {
  name: string;
  weight: number;
  /**
   * A weapon (item type 1, the engine's WIELD test, `commands/equip.ts`), and one that can backstab (item ability 116, engine
   * `commands/specialAttack.ts` `BACKSTAB_WEAPON_ABILITY`): the weapon pickers list only these. The game never shows ability
   * 116 to a player; listing by it is ADR-0028 (`SYS-platform-beta/automation-backstab-picker-capable`). Absent in an older catalogue.
   */
  weapon?: true;
  backstab?: true;
  /**
   * A light's strength (item type 6, ability 54: what `light <item>` adds, engine `commands/light.ts`): Travel lights a
   * carried one before a search in a room too dark for it (`Traveller.lamp`, nav-light-buy-on-way). Absent for any other.
   */
  light?: number;
  /**
   * Armour a player wears for protection (item type 0), left out of the Heal Items / Cure Items Add lists with weapons (owner s685,
   * by the item's visible type, never by what it does): rings and amulets (worn on Finger 4 / 13 or Neck 8) are not marked.
   */
  armour?: true;
  /**
   * Stays in hand after its last use (the item's `retainAfterUses`: the jade amulet), so having one or two left says nothing of
   * its uses: the Heal Items / Cure Items stock words never call it "low" (`itemStock`), only "Out of uses" once the game says so.
   */
  kept?: true;
  /**
   * automation-cures-beyond-poison-review (b), owner pick 4a (s686): what `use` of it cures, read from the spell it casts (item
   * ability 43, engine `commands/consume.ts` useNoTarget): ability 20 poison, 81 FREEDOM held, 73 against 107 blind. Routes the
   * Cure Items list only; never shown. Absent = none known (the list treats it as a poison cure, as before).
   */
  cures?: CureKind[];
}

export interface NavInputs {
  rooms: readonly (EngineRoom & LoopData["rooms"][number])[];
  shops: readonly DestinationShop[];
  maps: readonly EngineMap[];
  classNames: ReadonlyMap<number, string>;
  /** `classes.json`: what magic each class learns, for the spell shops' search words (`searchWords.ts`). */
  classes?: readonly LearnClass[];
  monsters: LoopData["monsters"];
  spawns: LoopData["spawns"];
  /** `spells.json`: the damage monsters' spells can do (`monsterTopHit`). */
  spells?: LoopData["spells"];
  /** What the text blocks bring (`spawnReach.ts` `scriptBrought`). */
  scripted?: LoopData["scripted"];
  /** `items.json`; only gettable items are kept. */
  items?: readonly { id?: number; name: string; weight: number; gettable?: boolean; type?: number; wornOn?: number; retainAfterUses?: boolean; abilities?: readonly { id: number; value?: number }[] }[];
  /** Where a new character starts (`map:room`): the catalogue's loop families must be reachable from it. */
  start?: string;
  /** Where a death returns a good or neutral character (`map:room`). */
  recall?: string;
  /** The loops' build progress, places done of all (`families.ts` onPlace; SYS-platform-beta/update-progress-not-clock). */
  onLoopsProgress?: (done: number, total: number) => void;
}

/** A new character's first room, Newhaven's Village Entrance: the vanilla world's `startRoom` (engine `data/worldData.ts`). */
export const START_ROOM = "1:2140";
/** The vanilla world's `recallRoom`, the Temple (engine `data/worldData.ts`). */
export const RECALL_ROOM = "1:2189";

/** The `start` / `recall` rooms of a `world.json` (as the engine reads it): a "map:room" string, else the vanilla room. */
export function worldRoomRef(world: unknown, field: "startRoom" | "recallRoom"): string {
  const v = world && typeof world === "object" ? (world as Record<string, unknown>)[field] : undefined;
  const m = typeof v === "string" ? /^\s*(\d+)\s*:\s*(\d+)\s*$/.exec(v) : null;
  return m ? `${Number(m[1])}:${Number(m[2])}` : field === "startRoom" ? START_ROOM : RECALL_ROOM;
}

/**
 * nav-areas-review (owner 2026-11-04): a loop through an arena room (roomType 2: level-capped, engine `commands/move.ts`)
 * says so in its name, since arena rooms keep their own rules (the Dungeon's loops, such as "Dungeon (Newhaven arena): giant rat, a thief and more", tour the Newhaven Arena).
 */
export function markArenaLoops(loops: { name: string; area?: string; steps: readonly { from: string; to: string }[] }[], rooms: readonly EngineRoom[]): void {
  const arena = new Set(rooms.filter((r) => r.roomType === 2).map((r) => `${r.mapNumber}:${r.roomNumber}`));
  for (const l of loops) {
    // After the region (nav-loop-region-names): "(Newhaven)" becomes "(Newhaven arena)".
    if (/arena/i.test(l.name) || !l.steps.some((st) => arena.has(st.from) || arena.has(st.to))) continue;
    // A family loop's area head ("Dungeon (Newhaven): ..." or "Dungeon: ...") carries the mark; any other name its end.
    const head = /^([^:]*?)( \(([^)]*)\))?: /.exec(l.name);
    if (head && (!l.area || head[1] === l.area)) l.name = `${head[1]} (${head[3] ? `${head[3]} arena` : "arena"}): ${l.name.slice(head[0].length)}`;
    else l.name = l.name.endsWith(")") ? `${l.name.slice(0, -1)} arena)` : `${l.name} (arena)`;
  }
}

/** Item ability 116: the weapon can backstab (engine `commands/specialAttack.ts` `BACKSTAB_WEAPON_ABILITY`, any value). */
const BACKSTAB_WEAPON_ABILITY = 116;

/** Worn slots of jewellery (engine `commands/inventory.ts` SLOT_LABELS): Finger 4, Neck 8, Finger 13. Not armour to a player. */
const JEWELLERY_SLOTS = new Set([4, 8, 13]);

/** Item ability 43 ONE TIME CAST: `use` casts the spell its value names (engine `commands/consume.ts` useNoTarget). */
const ITEM_CASTS_SPELL = 43;

/** What a spell cures (owner pick 4a): 20 cures poison, 81 FREEDOM ends a hold, 73 REMOVES against 107 BLIND USER ends blindness. */
function spellCures(abilities: readonly { id: number; value?: number }[]): CureKind[] {
  const out: CureKind[] = [];
  if (abilities.some((a) => a.id === 20)) out.push("poison");
  if (abilities.some((a) => a.id === 81)) out.push("held");
  if (abilities.some((a) => a.id === 73 && a.value === 107)) out.push("blind");
  return out;
}

/** A catalogue item: name and weight, and the flags the pickers filter by (ADR-0028): weapon, backstab, light, armour; `cures` with `spells`. */
export function catalogItem(i: { name: string; weight: number; type?: number; wornOn?: number; retainAfterUses?: boolean; abilities?: readonly { id: number; value?: number }[] },
  spells?: ReadonlyMap<number, { abilities: readonly { id: number; value?: number }[] }>): CatalogItem {
  const weapon = i.type === 1;
  const backstab = weapon && (i.abilities ?? []).some((a) => a.id === BACKSTAB_WEAPON_ABILITY);
  const light = i.type === 6 ? (i.abilities ?? []).find((a) => a.id === 54)?.value ?? 0 : 0;
  const armour = i.type === 0 && !JEWELLERY_SLOTS.has(i.wornOn ?? 0);
  const cures = spells ? [...new Set((i.abilities ?? []).filter((a) => a.id === ITEM_CASTS_SPELL)
    .flatMap((a) => spellCures(spells.get(a.value ?? 0)?.abilities ?? [])))] : [];
  return { name: i.name, weight: i.weight, ...(weapon ? { weapon: true as const } : {}), ...(backstab ? { backstab: true as const } : {}), ...(light > 0 ? { light } : {}),
    ...(armour ? { armour: true as const } : {}), ...(i.retainAfterUses ? { kept: true as const } : {}), ...(cures.length ? { cures } : {}) };
}

export function buildNavCatalog(layout: readonly LayoutRoom[], inputs: NavInputs): NavCatalog {
  const graph = buildRoomGraph(layout);
  const { areas, towns } = assignAreas(inputs.rooms, inputs.maps);
  const npcNames = new Map(inputs.monsters.map((m) => [m.id, m.name]));
  const lairNpcs = new Map(inputs.monsters.filter((m) => (m.experience ?? 0) > 0).map((m) => [m.id, m.name]));
  const spawnData: LoopData = {
    rooms: inputs.rooms, monsters: inputs.monsters, spawns: inputs.spawns, spells: inputs.spells, items: inputs.items, scripted: inputs.scripted,
  };
  const spawns = new SpawnIndex(spawnData);
  // A destination no room of which the start reaches with every gate waived has no way in at all: it is left off the list
  // (SYS-platform-beta/nav-no-way-unsourced, main s795; `route.ts` waivedReach). Without the start room in the graph, all stay.
  const startKey = inputs.start ?? START_ROOM;
  const reach = graph.rooms.has(startKey) ? waivedReach(graph, startKey) : undefined;
  const destinations = buildDestinations(inputs.rooms, inputs.shops, areas, inputs.classNames, npcNames, lairNpcs, inputs.start,
    shopClassWords(inputs.shops, inputs.items ?? [], inputs.spells ?? [], inputs.classes ?? []), tradeRooms(layout, inputs.rooms))
    .filter((d) => !reach || d.rooms.some((r) => reach.has(r)));
  // Levels are read through the game-data calibration (CharmLvl); no path file is fitted (owner s455).
  const calibration = { ...DEFAULT_CALIBRATION };
  const spellAbilities = new Map((inputs.spells ?? []).map((sp) => [sp.id, sp]));
  const items = (inputs.items ?? []).filter((i) => i.gettable !== false && i.name).map((i) => catalogItem(i, spellAbilities));
  const spawnKeys = inputs.rooms.map((r) => `${r.mapNumber}:${r.roomNumber}`).filter((k) => spawns.at(k).length > 0);
  const spawnTable = buildSpawnTable(spawnData, areas, calibration, pocketGates(graph, spawnKeys));
  for (const r of layout) for (const s of r.scriptSummons ?? []) {
    // A line with a test of its own (a carried item, a level) is left out: the fetch would have to meet it first.
    if (!s.needs.length) (spawnTable.called ??= []).push({ m: s.monster, at: `${r.map}:${r.room}`, phrase: s.phrase });
  }
  // The catalogue's loops (nav-starter-loops, owner s437; loop families, owner s571-s574, nav/families.ts): made from this
  // world's spawns, so a server with no path pack still has loops. Made from data only; no pack content.
  const of = (kind: Destination["kind"]) => destinations.filter((d) => d.kind === kind).flatMap((d) => d.rooms);
  const names = new Map(destinations.flatMap((d) => d.rooms.map((r) => [r, d.name] as const)));
  const dark = darkRooms(inputs.rooms, new Set(spawnKeys));
  const darkLight = darkLights(inputs.rooms, dark);
  const regions = regionNames(areas, towns, destinations);
  const starters = familyLoops({
    graph, table: spawnTable, here: inputs.start ?? START_ROOM, areaOf: (k) => areas.get(k), proper: regions,
    banks: of("bank"), temples: of("temple"), trainers: of("trainer"), serviceName: (r) => names.get(r), towns,
    dark: new Set(dark), darkLight: new Map(Object.entries(darkLight)),
    ...(inputs.onLoopsProgress ? { onPlace: inputs.onLoopsProgress } : {}),
  });
  nameLoopRegions(starters, inputs.rooms, areas, towns, regions);
  markArenaLoops(starters, inputs.rooms);
  addLoopWords(starters, inputs.rooms, areas, inputs.start ?? START_ROOM);
  // nav-gated-loop-drop-steer (owner s763): each gated loop's gate-key droppers, from the game's drop rows.
  const itemNames = new Map((inputs.items ?? []).flatMap((i) => (i.id !== undefined ? [[i.id, i.name] as const] : [])));
  markGateDrops(starters, graph, inputs.monsters, itemNames);
  const keyDrops = keyDropRows(graph, inputs.monsters, itemNames);
  // loop-rooms-make-nothing: a loop no room of which makes a monster is left out, last of all, so it keeps its id from every
  // other loop: a pin of it falls off and never opens another.
  const makes = makesMonsters(spawnData, spawns);
  const loops = dropSmallStarved(starters.filter((l) => l.steps.some((s) => makes(s.from))));
  return {
    destinations, loops, trainers: buildTrainers(inputs.rooms, inputs.shops, inputs.classNames), items,
    spawnTable, ...(keyDrops.length ? { keyDrops } : {}), dark, darkLight, roomAreas: packRoomAreas(areas),
    startRoom: inputs.start ?? START_ROOM, recallRoom: inputs.recall ?? RECALL_ROOM,
  };
}
