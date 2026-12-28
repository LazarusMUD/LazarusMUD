import { tournamentOn } from "../data/sysopOptions.js";
import { wallMinuteOfDay } from "../platform/serverZone.js";
import { boostedRegenDelay, everydayRate } from "./liveEvents.js";
import { sysopOptions } from "../data/sysopOptions.js";
import type { Clock, Rng } from "../util/rng.js";
import { spawnTime } from "../util/spawnClock.js";
import { killStampMinute } from "./monsterDeath.js";
import type { MonsterId, RoomCoords } from "../types/common.js";
import type { GameData, MonsterTemplate } from "../types/templates.js";
import type { MonsterInstance, Room } from "../types/world.js";
import type { WorldState } from "./state.js";
import { spawnMonster } from "./spawn.js";
import { gateCarriedDrops } from "./itemLimits.js";
import { displayEntryMovement } from "./hearMovement.js";
import { roomSpecificMonsterAlive } from "./roomAttributes.js";
import { roomKey } from "../types/templates.js";
import type { Player } from "../types/player.js";
import { BARE_ARRIVAL_TELL, createSpawnAnnouncer, spawnArrivalIsBare } from "./spawnAnnouncer.js";
import { castMonsterSpellByNumber, formatMonsterHitSpell, type MonsterHitSpellOutcome } from "../combat/monsterHitSpell.js";
import { VANILLA_SERVER_SETTINGS } from "./serverSettings.js";
import { clearSearchIfDown } from "./hiddenSearch.js";
import {
  buildSpawnTable,
  selectMonster,
  selectSpawnSourceDirection,
  uniqueRespawnRefused,
  type RespawnAnnouncer,
  type SpawnTable,
} from "./respawn.js";
import { u16 } from "../util/int16.js";

/** Monster types `generate_monster` withholds in tournament play (MTYPE_GUARD, MTYPE_ANGEL). */
const MTYPE_GUARD = 5;
const MTYPE_ANGEL = 37;

/**
 * `_GENERATE_MONSTER` — the ONE monster-generation primitive (F-172). Background
 * regen, the lair fill and permNpc respawn on entry (`_USER_ALLOWED_IN_ROOM`
 * F-168), the boot preload and sysop summons all call it with the same argument shape:
 * `(room, group=+0x557, specific=+0x464 byNumber, minIndex=+0x460, maxIndex=+0x462, -1, 0, 0)`,
 * or `(room, 0, permNpc, 0, 0x7fff, ...)` for the permNpc respawn.
 *
 * Gate order, each a silent `return 0` with no draw
 *   1. `maxIndex == 0` and no specific monster;
 *   2. the generation-busy flag (boot preload only; never set once the world runs);
 *   3. `maxRegen <= numMons`, unless the specific monster is the room's permNpc or `force` is set (F-245);
 *   4. no free slot among the room's 15;
 *   5. the regen delay after the room's last kill (room type 2 exempt; permNpc exempt);
 *   6. the control room's area cap `areaMax <= areaCount` (permNpc exempt).
 * Then the pick, the population limit and unique cooldown, loot, the random name (`_GET_RANDOM_NAME`),
 * placement, the home/area counters and the arrival line with its source-direction draws.
 *
 * Every step and its draw order is diffed against driven `_USER_ALLOWED_IN_ROOM` calls
 * (harness/fixtures/driven/lair-spawn-on-entry.json, world/lairSpawn.drivenTrace.test.ts).
 */

/** `_USER_ALLOWED_IN_ROOM`'s lair loop bound: `local_10` 0..15, so at most 16 calls. */
export const LAIR_FILL_MAX_CALLS = 16;
/** Room type 3, the lair (`_PROCESS_ROOM` glyph switch). */
export const LAIR_ROOM_TYPE = 3;
/** The minute-of-day wrap the DLL adds past midnight (`+ 0x5a0`). */
const MINUTES_PER_DAY = 1440;
/** `_GENERATE_MONSTER`'s instance name buffer `local_124` (0x1d bytes, `local_107 = 0`). */
const MONSTER_NAME_MAX = 28;
/** `_GET_RANDOM_NAME`: a line is picked when `GENRDN(0,100) < 10`. */
const RANDOM_NAME_PICK_BELOW = 10;
/** `_GET_RANDOM_NAME` stops after 1000 lines (`999 < local_10`). */
const RANDOM_NAME_MAX_LINES = 1000;

export interface GenerateOptions {
  /** A fixed monster id (`param_6/7`): the room's byNumber, or its permNpc. 0/undefined = pick. */
  specific?: MonsterId;
  /**
   * `_GENERATE_MONSTER`'s last argument (`param_12`): a script `summon` and a monster's Summon Creature cast pass 1,
   * skipping gates 3 (F-245), 5 and 6 (22037).
   */
  force?: boolean;
  /**
   * Collect the text this call tells the generating room (the arrival line, a creation spell's cast line) instead of sending
   * it, in print order: the caller owns where it falls in its own output (a monster's Summon Creature cast, whose round
   * narration comes later). Other rooms (`_DISPLAY_ENTRY_MOVEMENT`'s neighbours) are still told at once.
   */
  collect?: string[];
  /**
   * A single-target Summon Creature cast: the new monster is told to follow this player (the lock name
   * +0x1a) and is no one's friend (+0x114 = 0), written after the creation spell.
   */
  follow?: { id: number };
  /** Called with the new instance once it is placed, before the creation spell (a player's Summon Creature cast at a monster writes its `hunting` after the call, SYS-companions/summon-at-monster). */
  onCreated?: (instance: MonsterInstance) => void;
  /**
   * With `collect`: the bare yellow + prompt `_GENERATE_MONSTER` tells for an arrival whose message record has an empty first line (message 66, F-262) is
   * kept in the tail as `BARE_ARRIVAL_TELL`, in its place, for a host whose output interleaves tells (a monster's round). Off: the tail holds text only.
   */
  bareTell?: boolean;
}

/** Minute of day from a clock reading: `(NOW)` = hour*60 + minute, local time (the server's zone, platform/serverZone.ts). */
export function minuteOfDay(nowMs: number): number {
  return wallMinuteOfDay(nowMs);
}

/**
 * `_GET_RANDOM_NAME`, disassembled (the decompile loses the switch). The block's
 * lines are walked in order; each line becomes a candidate name, then draws `GENRDN(0,100)` and is
 * taken when the roll is below 10. A line `X:text` is a directive (jump table at)
 *   `A:` -> `<name> <text>`, `B:` -> `<text> <name>`, `F:` -> `<text>`, `N:` -> `<name>`;
 * any other line is used as written. An EMPTY candidate falls back to the template name. When no
 * line is taken, the LAST line's candidate stands (so a block ending in a blank line keeps the
 * plain name). Returns the template name when the block is missing.
 */
export function randomMonsterName(
  templateName: string,
  blockText: string | undefined,
  rng: Rng,
): string {
  if (blockText === undefined) return templateName;
  // The DLL walks a NUL-terminated buffer, splitting at each 0x0a; a trailing "\n" leaves an empty
  // last line, and the buffer's end (an empty remainder) stops the walk without a draw.
  const lines = blockText.split("\n");
  if (lines.length > 0 && lines[lines.length - 1] === "") lines.pop();
  let candidate = "";
  for (let i = 0; i < lines.length && i < RANDOM_NAME_MAX_LINES; i++) {
    candidate = nameCandidate(lines[i], templateName);
    if (rng.roll(0, 99) < RANDOM_NAME_PICK_BELOW) {
      return candidate === "" ? templateName : candidate;
    }
  }
  return candidate === "" ? templateName : candidate;
}

function nameCandidate(line: string, name: string): string {
  // STRNCPY into the 0x1c-byte DS buffer at 0x1138:0x1c, then STRCAT/STRNCAT with 0x1d - strlen.
  const join = (head: string, tail: string): string => {
    const h = head.slice(0, 0x1c) + " ";
    return h + tail.slice(0, Math.max(0, 0x1d - h.length));
  };
  if (line.length >= 2 && line[1] === ":") {
    const text = line.slice(2);
    switch (line[0]) {
      case "A": return join(name, text);
      case "B": return join(text, name);
      case "F": return text.slice(0, 0x1d);
      case "N": return name.slice(0, 0x1d);
    }
  }
  return line.slice(0, 0x1d);
}

export class MonsterGenerator {
  private spawnTable: SpawnTable;
  /** the minute of day the world booted; earlier minutes wrap by +1440. */
  readonly bootMinute: number;
  /**
   * The host's delivery of a creation / death spell's area cast (net/server.ts `deliverLifecycleCast`, world/lifecycleDelivery.ts):
   * its text for the room's players, their knock-downs and deaths. Absent (the pure tests) = the damage lands and nothing is told.
   */
  areaCastSink?: (cast: { monster: MonsterInstance; outcome: MonsterHitSpellOutcome; where: RoomCoords }) => void;

  constructor(
    private readonly world: WorldState,
    private readonly gameData: GameData,
    private readonly announcer: RespawnAnnouncer | null,
    private readonly clock: Clock,
  ) {
    this.spawnTable = buildSpawnTable(gameData.monsters);
    this.bootMinute = minuteOfDay(spawnTime(clock.now()));
  }

  /** A content publish changed the monster templates (content/liveApply.ts): the next spawn picks from the new table. */
  refreshSpawnTable(): void {
    this.spawnTable = buildSpawnTable(this.gameData.monsters);
  }

  /** `(NOW)` with the boot wrap, as both the regen-delay gate and the kill stamp use it. */
  wrappedMinute(): number {
    const m = minuteOfDay(spawnTime(this.clock.now()));
    return m < this.bootMinute ? m + MINUTES_PER_DAY : m;
  }

  /** One `_GENERATE_MONSTER` call. True iff a monster was placed (the DLL's non-zero return). */
  generate(room: Room, rng: Rng, opts: GenerateOptions = {}, tick = 0): boolean {
    const t = room.template;
    const specific = opts.specific ?? 0;
    const isPermNpc = specific !== 0 && specific === (t.permNpc ?? 0);
    const force = opts.force === true;
    // 1. : `if (param_9 == 0 && param_6/7 == 0) return 0` — maxIndex, or a fixed monster.
    if (specific === 0 && t.maxIndex === 0) return false;
    // 3. : `if (maxRegen <= numMons)` refuse, except for the room's own permNpc, and with `force` set
    // (: `if (param_12 == 0) return 0`). F-245: the engine applied this gate under force too, from the
    // confounded script `summon-40` case; driven 2026-10-23 (monster_attack_self.json, `self-s*-cap*`): a self cast's
    // summons place with maxRegen 0 (six of six).
    if (t.maxRegen <= (room.numMons ?? 0) && !isPermNpc && !force) return false;
    // 4. : a free slot among the 15.
    if (!room.monsters.some((m) => m === null)) return false;
    // 5. : the regen delay after the room's last kill. Unsigned 16-bit compares.
    const killed = room.killedMinute ?? 0;
    if (t.roomType !== 2 && killed !== 0 && !isPermNpc && !force) {
      const now = this.wrappedMinute();
      if (killed <= now) {
        const base = (t.regenDelay ?? 0) !== 0 ? (t.regenDelay as number) : minutesBeforeRegenerating();
        // D-032 / D-037 (live-events-more-effects, everyday-rates): the spawn rate times any event's boost sets the wait; no draw here.
        const delay = boostedRegenDelay(base, everydayRate(this.world, "spawnMultiplier"));
        if (u16(now - delay) <= killed) return false;
      }
    }
    // 6. : the control room's area cap (same map). A link to no room is cleared. The lookup runs under
    // `force` too, only the refusal is skipped, so a forced spawn (a summons) counts against the
    // area (driven boot fill, bootFill.drivenTrace.test.ts: room 6/2641's summons cap 6/2642).
    let control: Room | undefined;
    if ((room.controlRoom ?? 0) !== 0 && !isPermNpc) {
      control = this.world.getRoom({ ...room.coords, x: room.controlRoom as number });
      if (!control) {
        room.controlRoom = 0;
      } else if ((control.template.areaMax ?? 0) <= (control.areaCount ?? 0) && !force) {
        return false;
      }
    }

    // The pick: a fixed monster skips it; the permNpc is refused while alive.
    let template: MonsterTemplate | undefined;
    if (specific === 0) {
      const group = this.spawnTable.byGroup.get(t.monsterType) ?? [];
      const eligible = group.filter(
        (m) => (t.minIndex === 0 || t.minIndex <= m.index) && m.index <= t.maxIndex,
      );
      const picked = selectMonster(eligible, rng);
      if (!picked) return false;
      template = picked;
    } else {
      if (isPermNpc && roomSpecificMonsterAlive(room)) return false;
      template = this.gameData.monsters.get(specific);
      if (!template) return false;
    }

    // Tournament play: no Guard (type 5) and no Angel (type 37) is generated.
    if (tournamentOn() && (template.group === MTYPE_GUARD || template.group === MTYPE_ANGEL)) return false;

    // The population limit, then (uniques only) the respawn cooldown.
    if (template.gameLimit > 0) {
      if (countLiving(this.world, template.id) >= template.gameLimit) return false;
      const nowMinute = Math.floor(spawnTime(this.clock.now()) / 60_000);
      if (uniqueRespawnRefused(template, this.world.templateKillMinute(template.id), nowMinute, rng)) {
        return false;
      }
    }

    // Loot (currency, then drops) — spawnMonster; then the random name; then placement.
    // The follow chance is the template's, as on every spawn (`generate_monster`, F-102).
    const instance = spawnMonster(template, room.coords, rng, this.world.hasTemplateBeenKilled(template.id), template.follow, everydayRate(this.world, "dropMultiplier"));
    gateCarriedDrops(this.world, this.gameData, instance); // after the drop rolls: the gate draws nothing
    if (template.descTxt) {
      const block = this.gameData.textBlocks.get(template.descTxt);
      instance.name = randomMonsterName(template.name, block?.text, rng).slice(0, MONSTER_NAME_MAX + 1);
    }
    this.world.addMonster(instance);
    room.lastSpawnTime = tick;
    opts.onCreated?.(instance);

    // the room's own permNpc template sets the liveness bit, whatever picked it; anything
    // else counts against the room and its control room.
    if (template.id === (t.permNpc ?? 0)) {
      room.specAlive = true;
    } else {
      if (control) control.areaCount = (control.areaCount ?? 0) + 1;
      room.numMons = ((room.numMons ?? 0) + 1) & 0xff;
    }

    // F-124(c): the source-direction draws, then the arrival line.
    const sourceDirection = selectSpawnSourceDirection(t.exits, rng);
    const collect = opts.collect;
    const here = roomKey(room.coords);
    const announcer = collect && this.announcer
      ? createSpawnAnnouncer(
        this.gameData,
        (coords, text) => (roomKey(coords) === here ? collect.push(text) : this.announcer?.tellRoom?.(coords, text)),
        opts.bareTell ? (coords) => { if (roomKey(coords) === here) collect.push(BARE_ARRIVAL_TELL); } : undefined,
      )
      : this.announcer;
    // panel-unheard-arrivals: a bare-colour arrival prints no text, so the client panel holds the monster back. Marked before the
    // tell: its prompt redraw settles each occupant's panel.
    if (announcer && spawnArrivalIsBare(this.gameData, template)) this.world.markUnannouncedMonster(instance.instanceId);
    announcer?.announceSpawn(t, instance.name, template, sourceDirection);
    const tell = announcer?.tellRoom?.bind(announcer);
    if (tell) displayEntryMovement(this.world, room.coords, null, tell); // skip 0xb = none
    // the template's creation spell, cast by the new monster at level 1 with no player.
    this.castLifecycleSpell(instance, template, room, rng, template.createSpellNumber ?? 0, collect, undefined, opts.bareTell);
    if (opts.follow) {
      instance.aggroTarget = opts.follow.id;
      instance.lostTargetCounter = 0;
    }
    return true;
  }

  /**
   * A template's creation spell (`_GENERATE_MONSTER`) or death spell (`_CHECK_KILL_MONSTER`)
   * `monster_cast_spell_by_number(spell, 1, kmon, mon, -1, NULL)`, i.e. `castMonsterSpellByNumber` with no player and the
   * room's players as the area occupants. A Summon Creature ability generates inline into the monster's room (forced).
   * A self cast's text goes to the whole room through the announcer's `tellRoom`. An area cast's effects on the room's
   * players: the damage lands here, their text lines / knock-downs / deaths go to `areaCastSink` (world/lifecycleDelivery.ts).
   */
  castLifecycleSpell(
    monster: MonsterInstance,
    template: MonsterTemplate,
    room: Room,
    rng: Rng,
    spellId: number,
    collect?: string[],
    players?: Player[],
    /** `GenerateOptions.bareTell` of the generate call this cast belongs to: the summons it makes keep their bare arrival tells in the tail too. */
    bareTell?: boolean,
  ): MonsterHitSpellOutcome | undefined {
    if (!spellId) return undefined;
    const occupants = players ?? this.world.playersInChannelOrder().filter((p) => roomKey(p.room) === roomKey(room.coords));
    const configured = sysopOptions.DEATHHP; // `_CHECK_KILL_USER`'s :004e (data/sysopOptions.ts; index.ts reads the same)
    const out = castMonsterSpellByNumber(null, this.gameData, monster, template, spellId, 1, rng, {
      occupants,
      deathThreshold: configured,
      summon: (id) => {
        // the summoned monsters' own text is the cast's tail: collected in order
        const tail: string[] = [];
        this.generate(room, rng, { specific: id, force: true, collect: tail, ...(bareTell ? { bareTell: true } : {}) });
        return tail;
      },
    });
    // An area spell's damage lands on the room's players at once (`_MONSTER_CAST_AREA`); what the DLL told them while it ran (their text
    // lines, the knock-downs) and the deaths are the host's sink (world/lifecycleDelivery.ts), told in the cast's order.
    for (const h of out?.area?.hurt ?? []) {
      h.player.hp -= h.damage;
      h.player.dirty = true;
      // each damaged victim's `check_kill_user` clears the search flag at HP <= 0; a heal entry (negative, or -0) has none
      if (h.damage > 0 || Object.is(h.damage, 0)) clearSearchIfDown(h.player, this.world.getRoom(h.player.room));
    }
    if (out?.area) this.areaCastSink?.({ monster, outcome: out, where: room.coords });
    if (out?.self) {
      // `formatMonsterHitSpell` prints the cast line then the summons' tail, all of it told to the whole room
      const lines = formatMonsterHitSpell(this.gameData, out, monster.name, { name: "" }).toRoom;
      if (collect) collect.push(...lines);
      else {
        const tell = this.announcer?.tellRoom?.bind(this.announcer);
        if (tell) for (const line of lines) tell(room.coords, line);
      }
    }
    return out;
  }

  /**
   * The spawn half of `_USER_ALLOWED_IN_ROOM`, run when a player is about to enter
   * `room` — after the level-cap refusal and before the protected-room one.
   *   - The permNpc respawn: any room type, when the room has a permNpc and its liveness bit is clear.
   *   - The lair fill: a type-3 room with NO player in it calls `_GENERATE_MONSTER` until it returns 0,
   *     at most 16 times. The mover is still in the room it is leaving, so it does not count;
   *     `lookerPresent` is LOOK <dir>, whose looker already stands in the room (`_CMD_LOOK` moves it
   *     first), so a peek never fills a lair.
   */
  onUserAllowedInRoom(room: Room, rng: Rng, opts: { lookerPresent?: boolean } = {}): void {
    const t = room.template;
    const permNpc = t.permNpc ?? 0;
    if (permNpc !== 0 && !roomSpecificMonsterAlive(room)) {
      this.generate(room, rng, { specific: permNpc });
    }
    if (t.roomType !== LAIR_ROOM_TYPE) return;
    if (opts.lookerPresent || room.players.size > 0) return;
    for (let i = 0; i < LAIR_FILL_MAX_CALLS; i++) {
      if (!this.generate(room, rng, { specific: t.byNumber ?? 0 })) break;
    }
  }

  /**
   * `_CHECK_KILL_MONSTER`'s room bookkeeping. The HOME room: a monster of its permNpc template clears
   * its liveness bit (any copy homed there); any other monster decrements `numMons`, stamps
   * `killedMinute` and decrements the control room's `areaCount` (each floored at 0). Then the room
   * it DIED in is stamped too, for every monster — so a kill anywhere starts that room's regen delay.
   */
  onMonsterKilled(monster: MonsterInstance): void {
    const minute = u16(this.wrappedMinute());
    const home = this.world.getRoom(monster.homeRoom ?? monster.room);
    if (home && monster.templateId !== (home.template.permNpc ?? 0)) {
      if ((home.numMons ?? 0) > 0) home.numMons = (home.numMons as number) - 1;
      home.killedMinute = minute;
      releaseAreaCount(this.world, home);
    } else if (home) {
      home.specAlive = false;
    }
    const deathRoom = this.world.getRoom(monster.room);
    if (deathRoom) deathRoom.killedMinute = minute;
  }

  /**
   * `(monster, 1)`, the silent delete of a group-0x25 monster whose lock aged out: the
   * HOME room's `numMons` and its control room's `areaCount` go down (no permNpc test, no `killedMinute` stamp), and the
   * template's DateKilled/TimeKilled is stamped (the `param_2 != 0` leg). `Active` follows from the removal itself.
   */
  onMonsterRemoved(monster: MonsterInstance): void {
    const home = this.world.getRoom(monster.homeRoom ?? monster.room);
    if (home) {
      if ((home.numMons ?? 0) > 0) home.numMons = (home.numMons as number) - 1;
      releaseAreaCount(this.world, home);
    }
    this.world.markTemplateKilled(monster.templateId, killStampMinute(this.clock.now()));
  }
}

function releaseAreaCount(world: WorldState, home: Room): void {
  const link = home.controlRoom ?? 0;
  if (link === 0) return;
  const control = link === home.coords.x ? home : world.getRoom({ ...home.coords, x: link });
  if (control && (control.areaCount ?? 0) > 0) control.areaCount = (control.areaCount as number) - 1;
}

/** The server's regenerate wait in minutes (`SHOW` line); 5 after init (driven read-back). */
function minutesBeforeRegenerating(): number {
  return VANILLA_SERVER_SETTINGS.minutesBeforeRegenerating.value;
}

/** The engine's `Active` (template +0xa3): living instances, which vanilla reconciles to at boot. */
function countLiving(world: WorldState, templateId: MonsterId): number {
  let n = 0;
  for (const m of world.monsterValues()) if (m.templateId === templateId) n++; // no copy per spawn try (spawn-count-living-alloc)
  return n;
}

/**
 * The boot recount (`_PRELOAD_AND_GENERATE_BUFFERS`): every living monster
 * counts once against its HOME room's `numMons` and that room's control room's `areaCount`,
 * except the home room's own permNpc.
 */
export function recountRoomPopulations(world: WorldState): void {
  for (const m of world.allMonsters()) {
    const home = world.getRoom(m.homeRoom ?? m.room);
    if (!home || m.templateId === (home.template.permNpc ?? 0)) continue;
    home.numMons = ((home.numMons ?? 0) + 1) & 0xff;
    const link = home.controlRoom ?? 0;
    if (link === 0) continue;
    const control = world.getRoom({ ...home.coords, x: link } as RoomCoords);
    if (control) control.areaCount = (control.areaCount ?? 0) + 1;
  }
}
