import type { Clock, Rng } from "../util/rng.js";
import { boostedSpawnBar, everydayRate } from "./liveEvents.js";
import { defaultClock, defaultRng } from "../util/rng.js";
import type { Subsystem } from "../loop.js";
import type { Direction, MonsterId, RoomCoords } from "../types/common.js";
import type { GameData, MonsterTemplate, RoomExit, RoomTemplate } from "../types/templates.js";
import { ExitType } from "../types/templates.js";
import type { Room } from "../types/world.js";
import { NTERMS, type WorldState } from "./state.js";
import { MonsterGenerator } from "./generate.js";
import { monsterGenerationRateSeconds } from "./serverSettings.js";

// MAXGENERATE: a call stops once `made > MAXGENERATE`, so vanilla's 8 makes at most 9 counted
// monsters. The engine runs 32 so more players can be served at once (D-017, owner 2026-10-27); only the constant
// differs, so draws are unchanged until more than 9 spawns are due in one call.
const MAXGENERATE = 32;

const NOCCROOMS = 512;
const NROOMMONS = 15;
const ROOM_NORMAL = 0;
const ROOM_ARENA = 2;
const ROOM_LAIR = 3;

/** One occrooms entry (struct occroom). Room 0 = free. */
export interface OccRoom { room: number; map: number; nplayers: number; nmons: number }

// Opt-in Phase-2 walk trace for oracle byte-exact diagnostics (SPAWN_TRACE env). No-op otherwise.
const SPAWN_TRACE = !!process.env.SPAWN_TRACE;

// Cadence = `genrate` SECONDS, and it is a SERVER SETTING rather than a constant of the
// mechanic (F-106) — so it is read through `world/serverSettings.ts`, which carries the
// provenance: `_MY_RTKICK(…)` at boot, the sysop `configure GENRATE` writer
// and the `SHOW` line whose unit, seconds, fixes the cadence.
// There is NO ini/.MCV key for it — vanilla exposes it only as a runtime sysop command.

export interface SpawnTable {
  byGroup: Map<number, MonsterTemplate[]>;
}

export function buildSpawnTable(monsters: Map<number, MonsterTemplate>): SpawnTable {
  const byGroup = new Map<number, MonsterTemplate[]>();
  for (const [, m] of monsters) {
    let list = byGroup.get(m.group);
    if (!list) {
      list = [];
      byGroup.set(m.group, list);
    }
    list.push(m);
  }
  // The candidate list is `monqref`, built in the WCCKNMSR step order (load_monster_quickreferences), not by
  // number: a reused record slot puts 1118 before 1117 (driven boot fill, bootFill.drivenTrace.test.ts room 12/2092).
  const order = (m: MonsterTemplate) => m.physicalOrder ?? m.id;
  for (const list of byGroup.values()) list.sort((a, b) => order(a) - order(b));
  return { byGroup };
}

export function selectMonster(
  eligible: MonsterTemplate[],
  rng: Rng,
): MonsterTemplate | null {
  if (eligible.length === 0) return null;

  // DLL _GENERATE_MONSTER candidate select (@431-437, intent-sweep #9): the first
  // eligible candidate is picked with NO draw (`local_24 == -1` short-circuits the
  // `||`); every SUBSEQUENT candidate draws a SINGLE GENRDN(1,100) = [1,99] with an
  // if/elseif so pick and stop are MUTUALLY EXCLUSIVE:
  //   if (roll < 30) pick this candidate; else if (roll > 98) stop.
  // (The engine previously drew TWICE per iteration with [0,99] and independent
  //  `if`s, so it could both replace AND stop in one iteration — 2 draws vs 1.)
  let pick = eligible[0];
  for (let i = 1; i < eligible.length; i++) {
    const roll = rng.roll(1, 99);
    if (roll < 30) {
      pick = eligible[i];
    } else if (roll > 98) {
      break;
    }
  }
  return pick;
}

export type RespawnSubsystem = Subsystem;

/**
 * The unique-monster respawn cooldown (F-088), oracle byte-exact —
 * `_GENERATE_MONSTER` @0x8e1-0x9b9 (disassembled: the decompile loses the
 * random term to registers). Returns true iff the spawn is REFUSED.
 *
 *     base      = RegenTime * 60                          // minutes => RegenTime HOURS
 *     threshold = base + lngrnd(0, base>>2) - (base>>3)   // +-12.5% jitter
 *     refuse    = elapsedMinutes < threshold
 *
 * Three clauses guard it and every one is load-bearing (all three verified live):
 * `GameLimit == 1` (so it is a UNIQUE cooldown, not a global one), a non-zero kill
 * stamp, and a non-zero `RegenTime`. When any is false the gate is skipped WITHOUT
 * drawing — the draw is inside the branch, so its presence/absence is itself
 * observable in the trace.
 *
 * `lngrnd(0, hi)` is MBBSEmu's `Random.Next(0, hi)` = `[0, hi-1]`, so the engine
 * draws `roll(0, (base>>2) - 1)` (same convention as the F-056 currency rolls).
 *
 * ORACLE (fixtures/spawn/unique-respawn-timer.json, 2026-07-27): 14 DB-armed
 * templates spanning RegenTime 1/3/24 and elapsed 1..1441 min, each spawned once via
 * `sysop monster` — which routes through this same function. Every attempt's traced
 * jitter draw was read back by call site, and all 14 outcomes match this expression
 * exactly, including six armed to `elapsed == base` where the draw alone decides.
 */
export function uniqueRespawnRefused(
  template: MonsterTemplate,
  killMinute: number,
  nowMinute: number,
  rng: Rng,
): boolean {
  if (template.gameLimit !== 1) return false;
  if (killMinute === 0) return false; // DLL: DateKilled != 0 && TimeKilled != 0
  if (template.regenTime <= 0) return false;

  const base = template.regenTime * 60;
  const threshold = base + rng.roll(0, (base >> 2) - 1) - (base >> 3);
  return nowMinute - killMinute < threshold;
}

/**
 * F-124(c): the SOURCE DIRECTION a freshly-spawned monster arrived from (the family)
 * announced by `_GENERATE_MONSTER`. The DLL scans the
 * room's 8 LATERAL exit slots (`local_18` = 0..7 = N,S,E,W,NE,NW,SE,SW — the up/down
 * slots 8/9 are never scanned) and considers a slot only when it has a destination AND
 * its exit type is Open: `*(int*)(local_e + local_18*2 + 0x360) == 0`, i.e.
 * `rooms.json exits[i].type == 0` (re-analyst cross-ref, extract-dat.py:858/867). Among
 * the qualifying exits it does NOT pick uniformly — it is a per-candidate reservoir that
 * BIASES toward EARLIER-indexed exits: the first qualifier is taken with no draw, then each
 * SUBSEQUENT qualifier draws `GENRDN(1,10)` and replaces the running pick only when the roll
 * is >= 6, i.e. KEEPS the earlier pick when < 6. Reading verified by a direct control-flow
 * trace of (the `GENRDN < 6 -> goto -> ` path
 * SKIPS the `local_19 = local_18` assignment, so < 6 = keep, >= 6 = replace) — two
 * independent traces agree on the control flow; the re-analyst's earlier prose had the sense
 * inverted. Range: `GENRDN(1,10)` is `roll(1,9)` under the codebase's `GENRDN(min,max) =
 * [min, max-1]` convention (cf. selectMonster's `GENRDN(1,100)` -> `roll(1,99)`). This
 * bias/range is a below-Behavior-Verified-bar statistical detail — it never changes the
 * OUTPUT SPACE = {any qualifying lateral dir} U {null}; a live/byte-exact capture would be
 * needed to distinguish it, and none is owed at this relaxed tier. Zero qualifiers -> null
 * (the no-source branch,
 * dll-strings; a found direction takes the "from the %s" branch).
 *
 * ADR-0003 note: these source-dir draws consume slots in the process-global genrnd
 * stream, consistent with the existing per-spawn draws; any future in-combat-spawn
 * byte-exact capture must account for them.
 *
 * Exits are already stored in ascending-direction order (extract-dat.py emits slots 0..9
 * in order), but the filter+sort keeps this faithful to the DLL's slot scan regardless of
 * array order, and excludes the up/down (8/9) slots the DLL never visits.
 */
export function selectSpawnSourceDirection(exits: RoomExit[], rng: Rng): Direction | null {
  const candidates = exits
    .filter((e) => e.direction <= 7 && e.type === ExitType.Open)
    .sort((a, b) => a.direction - b.direction);
  if (candidates.length === 0) return null;
  let pick: Direction = candidates[0].direction;
  for (let i = 1; i < candidates.length; i++) {
    // Earlier-indexed exits are favored: KEEP the running pick when roll < 6, REPLACE
    // when roll >= 6 (control-flow-verified; see the doc comment). roll(1,9) == GENRDN(1,10).
    if (rng.roll(1, 9) >= 6) pick = candidates[i].direction;
  }
  return pick;
}

/** The pass's resume points (gennextusr ds38:1422 / gennextocc ds38:1424), static across calls. */
export interface SpawnCursor { nextUsr: number; nextOcc: number }

export interface RespawnOptions {
  /** MAXGENERATE; the DLL's 8 for driven diffs (default 32, D-017). */
  maxGenerate?: number;
  /** The host's channel count (`nterms`, default NTERMS); a driven case seats fewer. Players seated past it are walked after it. */
  nterms?: number;
}

/** `cursor` and `occrooms` are the DLL's statics, open to driven diffs. */
export type MonsterCreateSubsystem = RespawnSubsystem & { readonly cursor: SpawnCursor; readonly occrooms: OccRoom[] };

export interface RespawnAnnouncer {
  announceSpawn(
    roomTemplate: RoomTemplate,
    monsterName: string,
    monsterTemplate: MonsterTemplate,
    sourceDirection: Direction | null,
  ): void;
  /** A line to every player in a room (`_TELL_ROOM`, no exclusion): the spawn's `_DISPLAY_ENTRY_MOVEMENT`. */
  tellRoom?(coords: RoomCoords, text: string): void;
}

export function createRespawnSubsystem(
  world: WorldState,
  gameData: GameData,
  announcer: RespawnAnnouncer,
  rng: Rng = defaultRng,
  clock: Clock = defaultClock,
  /** The shared `_GENERATE_MONSTER` (F-172); built here when the caller has none. */
  generator: MonsterGenerator = new MonsterGenerator(world, gameData, announcer, clock),
  options: RespawnOptions = {},
): MonsterCreateSubsystem {
  const maxGenerate = options.maxGenerate ?? MAXGENERATE;
  const nterms = options.nterms ?? NTERMS;
  // One spawn attempt into `room` == one `_GENERATE_MONSTER(room)` call with the room's own
  // arguments (passes byNumber as the fixed monster, like the lair fill). Returns
  // true iff a monster was placed; the DLL's 0 is what stops the type-3 FILL loop.
  function attemptSpawn(room: Room, tick: number): boolean {
    if (SPAWN_TRACE) console.error(`    attemptSpawn room=${room.coords.x} type=${room.template.roomType}`);
    return generator.generate(room, rng, { specific: room.template.byNumber ?? 0 }, tick);
  }

  // The DLL's occupied-room table, static across calls (occrooms, ds38:0022). Each call
  // clears only the room numbers, so a slot pass 2 fills keeps the nplayers pass 1 last wrote there.
  const occrooms: OccRoom[] = Array.from({ length: NOCCROOMS }, () => ({ room: 0, map: 0, nplayers: 0, nmons: 0 }));

  const cursor: SpawnCursor = { nextUsr: 0, nextOcc: 0 };

  return {
    name: "monsterCreate",
    cadence: monsterGenerationRateSeconds(),
    cursor,
    occrooms,
    // generate_monsters_near_users (via background_monster_create every genrate sec).
    //
    //  Pass 1 — in-game players from channel gennextusr on. The player's room is looked up in the table by
    //    room NUMBER only (not map); a room not yet counted (nplayers 0) is counted and entered. Every
    //    player in a Normal/Arena room then draws genrdn(1,100), counted room or not, and a monster is
    //    made when nmons < 15 and nmons < nplayers and the roll is below 90 (Arena) / 5 (Normal). The
    //    counts are not updated after a spawn, so a second player in the room rolls on the same counts.
    //    A Lair is filled; Lair and other room types are never entered in the table.
    //  Pass 2 — table slots gennextocc..nterms-1. Each exit draws genrdn(1,100); a roll under 6 populates
    //    the room beyond (on the map of the last pass-1 player): one monster for Normal/Arena when it holds
    //    fewer than the slot's nplayers (that also ends the slot's exit walk), a fill for a Lair. The
    //    room is then appended to the table. (sic) The "already in the table" test is overwritten by
    //    the free-slot scan that follows it, so a room is re-entered every time; the appended slot's
    //    nplayers is whatever pass 1 last left in it.
    //  The cap — a Normal/Arena create that takes `made` past MAXGENERATE returns at once and leaves the
    //    resume point at that channel (pass 1) or slot (pass 2). A Lair fill tests `made <= MAXGENERATE`
    //    only after each create, so once over the cap it still makes one uncounted monster and goes on.
    //    Pass 1 ends with gennextusr = nterms, so the call after a pass-2 stop runs no pass 1, walks an
    //    empty table and draws nothing; a complete run resets both points to 0.
    //  Past the host's channels (ADR-0015 capacity; SYS-platform-beta/spawn-pass-skips-channels-past-65) — vanilla seats no
    //    player past channel nterms-1, so there is nothing there to match. Channels 0..nterms-1 are walked as above, same order
    //    and draws; the channels past them follow in channel order (the `playersInOnlineOrder` precedent, world/state.ts
    //    `buildPlayersInOnlineOrder`), and the table walk widens to the player count once that is over nterms, as a host with
    //    that many channels would walk it. With every player below nterms both bounds are nterms.
    update(tick: number) {
      let made = 0;
      for (const o of occrooms) o.room = 0;

      const fill = (room: Room): void => {
        while (attemptSpawn(room, tick) && made <= maxGenerate) made++;
      };
      const players = world.playersInChannelOrder();
      let usrEnd = nterms; // one past the last channel pass 1 walks
      for (const p of players) usrEnd = Math.max(usrEnd, (world.channelOf(p.id) ?? -1) + 1);
      const occEnd = Math.min(NOCCROOMS, Math.max(nterms, players.length)); // the table slots both passes walk

      // Pass 1: the rooms the players stand in.
      let mapnum = 0;
      for (const player of players) {
        const channel = world.channelOf(player.id);
        if (channel === undefined || channel < cursor.nextUsr) continue; // no channel: a test world's player, not in the game
        const roomnum = player.room.x;
        mapnum = player.room.map;
        let nmons = 0;
        let nplayers = 0;
        let slot = 0;
        // The scan always reaches a free slot (≤ nterms players, 512 slots), so the room it loads is
        // the player's own; a match on the room number only lends its counts.
        for (let j = 0; j < occEnd; j++) {
          if (occrooms[j].room === roomnum) {
            nmons = occrooms[j].nmons;
            nplayers = occrooms[j].nplayers;
            slot = j;
          } else if (occrooms[j].room === 0) {
            slot = j;
            break;
          }
        }
        const rm = world.findRoomByNumber(roomnum, mapnum);
        if (!rm) continue;
        const rt = rm.template.roomType;
        if (rt === ROOM_ARENA || rt === ROOM_NORMAL) {
          if (nplayers === 0) {
            nmons = rm.monsterCount;
            for (const p of players) if (p.room.map === mapnum && p.room.x === roomnum) nplayers++;
            occrooms[slot] = { room: roomnum, map: mapnum, nplayers, nmons };
          }
          const roll = rng.roll(1, 99);
          // D-032 / D-037 (live-events-more-effects, everyday-rates): the spawn rate moves the bar, never the draw.
          const bar = boostedSpawnBar(rt === ROOM_ARENA ? 90 : 5, everydayRate(world, "spawnMultiplier"));
          if (nmons < NROOMMONS && nmons < nplayers && bar > roll) {
            if (attemptSpawn(rm, tick)) {
              made++;
              if (made > maxGenerate) {
                cursor.nextUsr = channel;
                return;
              }
            }
          }
        } else if (rt === ROOM_LAIR) {
          fill(rm);
        }
      }
      cursor.nextUsr = usrEnd;

      // Pass 2: the rooms next to the occupied ones.
      for (let i = cursor.nextOcc; i < occEnd; i++) {
        if (occrooms[i].room === 0) continue;
        const src = world.findRoomByNumber(occrooms[i].room, occrooms[i].map);
        if (!src) continue;
        for (const exit of exitsByDirection(src.template.exits)) {
          const roomnum = exit.destination.x;
          if (roomnum === 0) continue;
          const g = rng.roll(1, 99);
          if (SPAWN_TRACE) console.error(`  P2 slot=${i} from=${occrooms[i].room} dir=${exit.direction} dest=${roomnum} roll=${g}`);
          if (g >= boostedSpawnBar(6, everydayRate(world, "spawnMultiplier"))) continue; // D-032, as pass 1
          const slot = occrooms.findIndex((o) => o.room === 0);
          // a match sets slot -1 but the free-slot scan overwrites it, so only a table with no free slot that
          // already lists the room skips it (no create, no stop, no append). no-finding: filling 512 entries in one call takes ~450 exit hits
          // at 5% of at most nterms x 10 exits, so no rig reaches it; the guard mirrors the source.
          if (slot === -1 && occrooms.some((o) => o.room === roomnum)) continue;
          const rm = world.findRoomByNumber(roomnum, mapnum);
          let stop = false;
          if (rm && (rm.template.roomType === ROOM_ARENA || rm.template.roomType === ROOM_NORMAL)) {
            if (occrooms[i].nplayers > rm.monsterCount) {
              stop = true; // k=NDIRS: the last exit tried for this slot
              if (attemptSpawn(rm, tick)) {
                made++;
                if (made > maxGenerate) {
                  cursor.nextOcc = i;
                  return;
                }
              }
            }
          } else if (rm && rm.template.roomType === ROOM_LAIR) {
            fill(rm);
          }
          if (slot !== -1) {
            occrooms[slot].room = roomnum;
            occrooms[slot].map = mapnum;
          }
          if (stop) break;
        }
      }
      cursor.nextUsr = 0;
      cursor.nextOcc = 0;
    },
  };
}

/** A room's exits in direction order (rm->exits[0..NDIRS-1]). */
function exitsByDirection(exits: RoomExit[]): RoomExit[] {
  return [...exits].sort((a, b) => a.direction - b.direction);
}
