import { ExitRelockList } from "./exitRelock.js";
import { GossipRelay } from "../commands/gossipRelay.js";
import { MonsterCache } from "./monsterCache.js";
import { releaseInstanceId } from "./spawn.js";
import { RetainedExpStore } from "./retainedExp.js";
import { GangInvites, GangStore } from "./gangs.js";
import { VANILLA_OPERATOR_OPTIONS, type OperatorOptions } from "./operatorOptions.js";
import { NO_EVENT_BOOST, effectiveOperatorOptions, type EventBoost } from "./liveEvents.js";
import { EvilTimers } from "../combat/evilTimers.js";
import { AutocombatRing } from "../combat/autocombatRing.js";
import type { Direction, MonsterId, RoomCoords } from "../types/common.js";

/**
 * F-111 — the DLL monster breadcrumb array (`monster+0x34`) holds 10 live slots
 * (indices 1..10; slot 0 is dead/unused). `_MOVE_MONSTER` shifts toward the high
 * index dropping the oldest, so the trail never exceeds 10 entries.
 */
export const MONSTER_TRAIL_MAX = 10;
import type { Player } from "../types/player.js";
import { ShopStock } from "./shopStock.js";
import { GangShops } from "./gangShops.js";
import { ItemCounts } from "./itemLimits.js";
export { createRoom } from "./newRoom.js";
import { roomKey } from "../types/templates.js";
import type { MonsterInstance, Room } from "../types/world.js";
import type { MonsterGenerator } from "./generate.js";
import { MargvTable } from "./margv.js";
import { MonsterSlowPass } from "./monsterSlowUpdate.js";


/**
 * Persistence seam for per-monster-TEMPLATE world state (F-085). Deliberately a
 * narrow interface rather than a `PlayerDatabase` dependency: the harness and every
 * unit test construct a `WorldState` with no database at all, and should keep being
 * able to. `PlayerDatabase` satisfies this structurally.
 */
export interface MonsterStateStore {
  /** `[templateId, killMinute]` for every template whose DateKilled stamp is set. */
  loadKillStamps(): Iterable<readonly [MonsterId, number]>;
  markKilled(templateId: MonsterId, killMinute: number): void;
}

/**
 * `_NTERMS`, the host's channel count as the module sees it: `_SHUFFLE_MAPPINGS` drew GENRDN(0, 65) 65 times per pair
 * column on the 64-channel oracle (fixtures/multisession/reselect-trace.csv, 14 shuffles).
 */
export const NTERMS = 65;

export class WorldState {
  /**
   * SYS-platform-beta/panel-unheard-arrivals (owner 2026-11-16, ADR-0021): occupant keys (`p:<id>` / `m:<instanceId>`, as
   * net/occupants.ts) whose latest arrival in their room printed nothing to its occupants (a script or spell teleport, an
   * eviction, a login, a quiet sneak, an exit or portal with no arrival line, a bare-colour spawn). The client panel holds
   * them back until the viewer's next room view. Cleared by the entity's next move, spawn or removal.
   */
  private readonly unannounced = new Set<string>();
  /**
   * SYS-platform-beta/panel-unheard-departures (owner 2026-11-16, ADR-0021): occupant key -> the room (`roomKey`) it last left
   * without a line to that room's occupants (a script or spell teleport, an eviction, a suicide respawn, a quiet sneak, an
   * exit or portal with no departure line, a silent monster removal). A panel in that room keeps it until the viewer's next
   * room view. Kept per room, not per entity, so a later announced departure from another room does not drop it there.
   * Cleared by the entity's next announced departure from that room, a spawn, or leaving the game.
   */
  private readonly silentDepartures = new Map<string, string>();
  /**
   * SYS-platform-beta/perf-settle-scope: rooms whose occupants changed (a player or monster in or out) since the last panel
   * sweep took them (`takeTouchedRooms`). The after-command sweep settles only the panels of these rooms, the actor's and
   * those of sessions sent a frame; the tick-end sweep settles everyone.
   */
  private touched = new Set<Room>();
  /**
   * Shop stock persistence (F-086). Public because the mutation sites are the buy
   * and sell commands, which hold a `ctx.world` and nothing else; the object is
   * inert until `attach` is called, so tests and the harness pay nothing for it.
   */
  readonly shopStock = new ShopStock();
  /** The gang house shops' live records (world/gangShops.ts; SYS-gangs/controller-key-stock). */
  readonly gangShops = new GangShops();

  /** `arenasafe`: a type-5 room is a death-free colliseum while set. Boots 1 (= hangup.ts `ARENA_FLAG`, not imported: a cycle); the console option ARENASAFE sets it (data/sysopOptions.ts). */
  arenaSafe = true;

  /**
   * The world count per limited item (the DLL's item +0x2f0, world/itemLimits.ts). Persisted as a snapshot (`item_counts`,
   * SYS-inventory/limited-items-shops), so it is inert until the boot seeds it.
   */
  readonly itemCounts = new ItemCounts();
  /** The experience a final death / reroll leaves for the account's next character (KEEPEXP; world/retainedExp.ts). */
  readonly retainedExp = new RetainedExpStore();
  /** The WCCGANGS records (world/gangs.ts; the server attaches the DB at boot) and the memory-only invitation list. */
  readonly gangs = new GangStore();
  readonly gangInvites = new GangInvites();

  /** Operator knobs (world/operatorOptions.ts, ADR-0014): vanilla unless the boot sets them from the environment. */
  operatorOptions: OperatorOptions = { ...VANILLA_OPERATOR_OPTIONS };
  /**
   * SYS-platform-beta/live-events (ADR-0025): what the running timed events add; the server's loop sets it. None by default,
   * and the harness never schedules one, so its world stays vanilla.
   */
  eventBoost: EventBoost = NO_EVENT_BOOST;

  /** The rates every award reads: the operator options times the running events (world/liveEvents.ts). */
  effectiveOptions(): OperatorOptions {
    return effectiveOperatorOptions(this.operatorOptions, this.eventBoost);
  }

  /** The evil-timer list (combat/evilTimers.ts): not persisted, like the DLL's heap list. */
  readonly evilTimers = new EvilTimers();
  /** The gossip relay a console add-on runs (commands/gossipRelay.ts, addon-discord-gossip D1); off unless a console turns it on. */
  readonly gossipRelay = new GossipRelay();

  /** The exit relock list (world/exitRelock.ts): not persisted, like the DLL's heap list. */
  readonly exitRelock = new ExitRelockList();

  /** The host's shared INPUT / MARGV (world/margv.ts): every typed line in the game parses into it. */
  readonly margv = new MargvTable();

  /**
   * The online mapping (`DS:0xe0e`, a byte per channel): the order in which visits users and scans
   * them as targets. `_SHUFFLE_MAPPINGS` reshuffles it at boot and at the top of every SLOW tick
   * (combat/onlineOrder.ts). The channel (user number) belongs to the CONNECTION, as on the host: the lowest free one
   * at connect (`reserveChannel`), kept through the login screen, a quit to the menu and a re-entry, and freed when
   * the connection closes (live breaklegs 2026-10-17: MBBSEmu `PointerDictionary.Allocate`, lowest free, not FIFO).
   */
  readonly onlineOrder: number[] = Array.from({ length: NTERMS }, (_, i) => i);
  /** The last engage sequence number handed out (`Player.engageSeq`, the autocombat ring's append order). */
  engageCounter = 0;
  /** Which SLOW pass each monster was last updated in (world/monsterSlowUpdate.ts). */
  readonly monsterSlowPass = new MonsterSlowPass();
  /** The autocombat ring queue (`acqueue`): one global ring, duplicate slots and all (combat/autocombatRing.ts). */
  readonly autocombatRing = new AutocombatRing();
  private channels = new Map<number, number>();
  /** Channels held by open connections (`reserveChannel`), whether or not a character is in the game on them. */
  private heldChannels = new Set<number>();

  /**
   * The shared `_GENERATE_MONSTER` (F-172, world/generate.ts). Set at boot by the server; the
   * movement and death paths reach it through the world. Unset in most unit tests, which then
   * generate nothing on entry.
   */
  generator?: MonsterGenerator;
  /**
   * `attack_monster_user`: one monster round on a player, the combat subsystem's own (combat/autocombat.ts
   * `attackFrom`). Set when that subsystem is created; the move path's free attack reaches it through the world. Unset = no round.
   */
  monsterAttack?: (monster: MonsterInstance, victim: Player) => void;

  private rooms = new Map<string, Room>();
  private players = new Map<number, Player>();
  private monsters = new Map<number, MonsterInstance>();
  /** The DLL monster cache's slot order (world/monsterCache.ts); a driven rig swaps in its own size. */
  monsterCache = new MonsterCache();
  /**
   * WHEN each template was last killed — the engine's stand-in for the DLL's
   * `DateKilled`/`TimeKilled` stamp on the monster record (WCCKNMSR @174/@176),
   * stored as **minutes since the Unix epoch** because that is the DLL's own
   * resolution: `_CALC_MINUTES_DIFFERENCE` reduces both stamps to
   * `days*1440 + hour*60 + minute` and discards seconds entirely.
   *
   * Two mechanics read it: the spawn-time drop roll (F-085) tests only *presence*
   * (`DateKilled != 0`), and the unique respawn timer (F-088) needs the value.
   * A stamp of 0 therefore means "killed, but the WHEN is unknown" — vanilla can
   * never produce that (its gate requires a non-zero stamp), but a row written by
   * the pre-F-088 flag-only schema can, so it is representable and reads as
   * "killed" for F-085 while skipping the F-088 timer, exactly as a zero
   * `DateKilled` does in the DLL.
   *
   * Vanilla PERSISTS the stamp in the monster DAT, so both mechanics are per WORLD,
   * forever. `attachMonsterStateStore` wires that persistence in (SQLite in the real
   * server); without a store this stays a per-process map, which is what tests and
   * the harness want.
   */
  private killStamps = new Map<MonsterId, number>();
  private monsterStateStore: MonsterStateStore | null = null;

  /**
   * Wire up persistence for the kill stamp and hydrate what is already recorded.
   * MUST be called BEFORE any monster is spawned — the boot spawn loop reads the
   * killed set to decide whether drop slots roll (F-085).
   */
  attachMonsterStateStore(store: MonsterStateStore): void {
    this.monsterStateStore = store;
    for (const [id, minute] of store.loadKillStamps()) this.killStamps.set(id, minute);
  }

  /**
   * DLL: stamps DateKilled/TimeKilled on the template when the monster dies
   * (`_CHECK_KILL_MONSTER` @0x1c4). `killMinute` is minutes since the epoch.
   *
   * Unlike the pre-F-088 flag this OVERWRITES: the DLL re-stamps on every kill,
   * which is what makes the respawn timer measure from the LATEST death.
   */
  markTemplateKilled(templateId: MonsterId, killMinute: number): void {
    this.killStamps.set(templateId, killMinute);
    this.monsterStateStore?.markKilled(templateId, killMinute);
  }

  /** DLL: `template.DateKilled != 0`. */
  hasTemplateBeenKilled(templateId: MonsterId): boolean {
    return this.killStamps.has(templateId);
  }

  /**
   * Minutes-since-epoch of the template's last death, or 0 when never killed (or
   * killed before the stamp was recorded) — i.e. the DLL's packed `DateKilled`/
   * `TimeKilled` pair reduced to the single number its own comparison uses.
   */
  templateKillMinute(templateId: MonsterId): number {
    return this.killStamps.get(templateId) ?? 0;
  }

  getRoom(coords: RoomCoords): Room | undefined {
    return this.rooms.get(roomKey(coords));
  }

  /** Mark the room's panels for the next sweep (perf-settle-scope); membership changes here call it themselves. */
  touchRoom(coords: RoomCoords): void {
    const r = this.getRoom(coords);
    if (r) this.touched.add(r);
  }

  /** The rooms touched since the last call; the set is emptied. */
  takeTouchedRooms(): Set<Room> {
    const t = this.touched;
    this.touched = new Set();
    return t;
  }

  allRooms(): Room[] {
    return [...this.rooms.values()];
  }

  addRoom(room: Room): void {
    this.rooms.set(roomKey(room.coords), room);
  }

  /** A content publish deleted the room (content/liveApply.ts moves what was in it first). */
  removeRoom(coords: RoomCoords): void {
    const r = this.getRoom(coords);
    if (!r) return;
    this.rooms.delete(roomKey(coords));
    this.touched.delete(r);
  }

  getPlayer(id: number): Player | undefined {
    return this.players.get(id);
  }

  /** A new connection's channel: the lowest one no connection or in-game player holds. */
  reserveChannel(): number {
    const used = new Set([...this.heldChannels, ...this.channels.values()]);
    let ch = 0;
    while (used.has(ch)) ch++;
    this.heldChannels.add(ch);
    return ch;
  }

  /** The connection closed: its channel is free again. */
  releaseChannel(ch: number): void {
    this.heldChannels.delete(ch);
  }

  /** `channel`: the entering connection's (`reserveChannel`); without one (in-process callers) the lowest free. */
  addPlayer(player: Player, channel?: number): void {
    this.players.set(player.id, player);
    this.rosterVersion++;
    if (player.room) this.touchRoom(player.room);
    if (channel !== undefined) this.channels.set(player.id, channel);
    else if (!this.channels.has(player.id)) {
      const used = new Set([...this.heldChannels, ...this.channels.values()]);
      let ch = 0;
      while (used.has(ch)) ch++;
      this.channels.set(player.id, ch);
    }
  }

  /**
   * Called with each player as they leave the world (`removePlayer`), in their final state. The content publisher's window
   * check (content/livePublish.ts): everyone who left between a publish's ask and its drain is checked by what they held.
   * Host plumbing, no game effect. Returns the unsubscribe.
   */
  onRemovePlayer(fn: (player: Player) => void): () => void {
    this.removeListeners.add(fn);
    return () => this.removeListeners.delete(fn);
  }

  private readonly removeListeners = new Set<(player: Player) => void>();

  removePlayer(id: number): void {
    const gone = this.players.get(id);
    if (gone && this.removeListeners.size) for (const fn of this.removeListeners) fn(gone);
    if (gone?.room) this.touchRoom(gone.room);
    this.players.delete(id);
    if (this.unannounced.size) this.unannounced.delete(`p:${id}`);
    if (this.silentDepartures.size) this.silentDepartures.delete(`p:${id}`);
    this.rosterVersion++;
    this.channels.delete(id);
    // clear_gang_invitations(unum, NULL) as the player leaves the game: cmd_quit and cleanup_when_user_leaves
    // (hangup); the list is keyed by channel in the DLL, by player id here (SYS-gangs/invitation-list)
    this.gangInvites.clear(id);
  }

  /** The player's channel (user number), or undefined when offline. */
  channelOf(id: number): number | undefined {
    return this.channels.get(id);
  }

  /** Online players in `onlineOrder` (channels past the mapping's width follow, by channel). */
  playersInOnlineOrder(): readonly Player[] {
    // s446 perf-online-order: the monster pass asked for this list once per monster per player visited (O(players^2 x monsters)
    // a round in a crowded hunting room). It changes only with the roster (addPlayer/removePlayer) and the mapping
    // (`shuffleMappings`, which calls `onlineOrderChanged`), so it is kept until one of those runs. Under vitest every hit is
    // rebuilt and compared: a writer that skips `onlineOrderChanged` fails loudly.
    if (this.onlineOrderCache && this.onlineOrderCache.version === this.rosterVersion) {
      if (process.env.VITEST === "true") {
        const fresh = this.buildPlayersInOnlineOrder();
        const held = this.onlineOrderCache.list;
        if (fresh.length !== held.length || fresh.some((p, i) => p !== held[i])) throw new Error("playersInOnlineOrder: stale cache (an onlineOrder/roster write skipped onlineOrderChanged)");
      }
      return this.onlineOrderCache.list;
    }
    const list = this.buildPlayersInOnlineOrder();
    this.onlineOrderCache = { version: this.rosterVersion, list };
    return list;
  }

  /** The online mapping or the roster changed: `playersInOnlineOrder` rebuilds on its next call. */
  onlineOrderChanged(): void {
    this.rosterVersion++;
  }

  private rosterVersion = 0;
  /** Bumps on every roster or online-order change (perf-party-online-scope: the after-command `online` list reuses its last build). */
  get rosterStamp(): number {
    return this.rosterVersion;
  }
  private onlineOrderCache: { version: number; list: readonly Player[] } | null = null;

  private buildPlayersInOnlineOrder(): Player[] {
    const byChannel = new Map<number, Player>();
    for (const [id, ch] of this.channels) {
      const p = this.players.get(id);
      if (p) byChannel.set(ch, p);
    }
    const out: Player[] = [];
    for (const ch of this.onlineOrder) {
      const p = byChannel.get(ch);
      if (p) out.push(p);
    }
    for (const ch of [...byChannel.keys()].filter((c) => c >= NTERMS).sort((a, b) => a - b)) out.push(byChannel.get(ch)!);
    return out;
  }

  /**
   * Players in usrnum (channel) order, the order the DLL's `_NTERMS` loops walk (area on-hit spells, type-13 casts, the "Also here"
   * line and the name scans: SYS-melee-combat/usrnum-order, SYS-room-display/player-order). A player with no channel (a
   * test world) sorts after the rest, in world order.
   */
  playersInChannelOrder(): Player[] {
    const ch = (p: Player): number => this.channels.get(p.id) ?? Number.MAX_SAFE_INTEGER;
    return this.allPlayers().sort((a, b) => ch(a) - ch(b));
  }

  allPlayers(): Player[] {
    return [...this.players.values()];
  }

  allMonsters(): MonsterInstance[] {
    return [...this.monsters.values()];
  }

  /** The living monsters without a copy (SYS-platform-beta/spawn-count-living-alloc): for a read-only scan that adds or removes none. */
  monsterValues(): IterableIterator<MonsterInstance> {
    return this.monsters.values();
  }

  getMonster(instanceId: number): MonsterInstance | undefined {
    return this.monsters.get(instanceId);
  }

  /** `slot`: a restored monster's saved room slot (SYS-spawn/active-monster-persistence), used when free; else the first free one. */
  addMonster(monster: MonsterInstance, slot = -1): void {
    this.monsters.set(monster.instanceId, monster);
    if (this.unannounced.size) this.unannounced.delete(`m:${monster.instanceId}`);
    if (this.silentDepartures.size) this.silentDepartures.delete(`m:${monster.instanceId}`);
    this.monsterCache.load(monster.instanceId);
    const room = this.getRoom(monster.room);
    if (room) {
      this.touched.add(room);
      if (slot >= 0 && slot < room.monsters.length && room.monsters[slot] === null) {
        room.monsters[slot] = monster.instanceId;
        room.monsterCount++;
        return;
      }
      for (let i = 0; i < room.monsters.length; i++) {
        if (room.monsters[i] === null) {
          room.monsters[i] = monster.instanceId;
          room.monsterCount++;
          break;
        }
      }
    }
  }

  /**
   * `confirm_monster_in_room` then `add_monster_to_room`, as `attack_monster_user` runs them
   * true = the monster was not in its room's slots; it then takes the first free one, if any (a full room leaves it unlisted).
   * Only a restored save with an overfull room produces the state (addMonster's fallback, 's `slot != -1`).
   */
  relistMonster(monster: MonsterInstance): boolean {
    const room = this.getRoom(monster.room);
    if (room?.monsters.includes(monster.instanceId)) return false;
    const free = room ? room.monsters.indexOf(null) : -1;
    if (room && free !== -1) {
      this.touched.add(room);
      room.monsters[free] = monster.instanceId;
      room.monsterCount++;
    }
    return true;
  }

  /** `silent`: the removal prints nothing to the room (`(monster, 1)`); see `silentDepartures`. */
  removeMonster(instanceId: number, silent = false): void {
    const monster = this.monsters.get(instanceId);
    if (monster) this.noteDeparture(`m:${instanceId}`, roomKey(monster.room), silent);
    if (monster) {
      const room = this.getRoom(monster.room);
      if (room) {
        this.touched.add(room);
        for (let i = 0; i < room.monsters.length; i++) {
          if (room.monsters[i] === instanceId) {
            room.monsters[i] = null;
            room.monsterCount--;
            break;
          }
        }
      }
    }
    if (this.monsters.delete(instanceId)) releaseInstanceId(instanceId); // `delete_monster` + the free-list push (world/spawn.ts)
    if (this.unannounced.size) this.unannounced.delete(`m:${instanceId}`);
    this.monsterCache.free(instanceId);
  }

  /** The monsters in the DLL cache's walk order (`find_monster_in_memory`): slots 0..`last`, then the overflow. */
  monstersInCacheOrder(last?: number): MonsterInstance[] {
    return this.monsterCache.order(last).flatMap((id) => this.monsters.get(id) ?? []);
  }

  monstersInRoom(coords: RoomCoords): MonsterInstance[] {
    const room = this.getRoom(coords);
    if (!room) return [];
    const result: MonsterInstance[] = [];
    for (const id of room.monsters) {
      if (id === null) continue;
      const m = this.monsters.get(id);
      if (m) result.push(m);
    }
    return result;
  }

  /**
   * `unannounced`: the arrival prints nothing to the new room's occupants (see `unannounced`); `silentLeave`: the departure
   * prints nothing to the old room's (see `silentDepartures`).
   */
  enterRoom(player: Player, coords: RoomCoords, unannounced = false, silentLeave = false): void {
    if (unannounced) this.unannounced.add(`p:${player.id}`);
    else if (this.unannounced.size) this.unannounced.delete(`p:${player.id}`);
    const from = roomKey(player.room);
    if (from !== roomKey(coords)) this.noteDeparture(`p:${player.id}`, from, silentLeave);
    const oldRoom = this.getRoom(player.room);
    if (oldRoom) {
      oldRoom.players.delete(player.id);
      this.touched.add(oldRoom);
    }

    player.room = { ...coords };
    const newRoom = this.getRoom(coords);
    if (newRoom) {
      newRoom.players.add(player.id);
      this.touched.add(newRoom);
    }
  }

  leaveRoom(playerId: number): void {
    const player = this.players.get(playerId);
    if (!player) return;
    const room = this.getRoom(player.room);
    if (room) {
      room.players.delete(playerId);
      this.touched.add(room);
    }
  }

  // DLL _TAKE_MONSTER_FROM_ROOM + _ADD_MONSTER_TO_ROOM:
  // Transfers a monster between rooms. Returns false if destination room is full.
  //
  // F-111: the DLL bakes the breadcrumb push into the shared `_MOVE_MONSTER` primitive
  //  — EVERY relocation (wander, pack-follow, pursuit) records the trail.
  // When `direction` is supplied we push the observationally-equivalent
  // `{room: fromRoom, direction}` (see MonsterInstance.trail) BEFORE overwriting the
  // room, capped at MONSTER_TRAIL_MAX. Callers that don't know/track a direction
  // (or legacy/test instances with no `trail`) leave the trail untouched.
  moveMonster(
    monster: MonsterInstance,
    destination: RoomCoords,
    direction?: Direction,
  ): boolean {
    const destRoom = this.getRoom(destination);
    if (!destRoom) return false;

    let destSlot = -1;
    for (let i = 0; i < destRoom.monsters.length; i++) {
      if (destRoom.monsters[i] === null) {
        destSlot = i;
        break;
      }
    }
    if (destSlot === -1) return false;

    // `take_monster_from_room` first: a monster its room does not list (or no room) does not move.
    const srcRoom = this.getRoom(monster.room);
    const srcSlot = srcRoom ? srcRoom.monsters.indexOf(monster.instanceId) : -1;
    if (!srcRoom || srcSlot === -1) return false;
    srcRoom.monsters[srcSlot] = null;
    srcRoom.monsterCount--;

    // F-111: record the breadcrumb BEFORE the room is overwritten. Mirrors the player
    // trail guard in commands/move.ts; init lazily so callers that don't pass a
    // direction and instances built without a `trail` field are unaffected.
    if (direction !== undefined) {
      monster.trail ??= [];
      monster.trail.push({ room: { ...monster.room }, direction });
      if (monster.trail.length > MONSTER_TRAIL_MAX) monster.trail.shift();
    }

    destRoom.monsters[destSlot] = monster.instanceId;
    destRoom.monsterCount++;
    this.touched.add(srcRoom);
    this.touched.add(destRoom);
    this.noteDeparture(`m:${monster.instanceId}`, roomKey(monster.room), false); // every monster move prints its departure line
    monster.room = { ...destination };
    monster.dirty = true;
    if (this.unannounced.size) this.unannounced.delete(`m:${monster.instanceId}`); // every monster move prints its arrival line
    return true;
  }

  /** A monster's arrival printed nothing to the room (a bare-colour spawn, F-262): see `unannounced`. */
  markUnannouncedMonster(instanceId: number): void {
    this.unannounced.add(`m:${instanceId}`);
    const m = this.monsters.get(instanceId);
    if (m) this.touchRoom(m.room);
  }

  private noteDeparture(key: string, from: string, silent: boolean): void {
    if (silent) this.silentDepartures.set(key, from);
    else if (this.silentDepartures.size && this.silentDepartures.get(key) === from) this.silentDepartures.delete(key);
  }

  /** Whether the occupant's latest departure from room `from` (`roomKey`) printed nothing to it. */
  departureSilent(key: string, from: string): boolean {
    return this.silentDepartures.size > 0 && this.silentDepartures.get(key) === from;
  }

  /** Whether the occupant's latest arrival printed nothing to the room (`p:<id>` / `m:<instanceId>`). */
  arrivalUnannounced(key: string): boolean {
    return this.unannounced.size > 0 && this.unannounced.has(key);
  }

  findRoomByNumber(roomNumber: number, map = 1): Room | undefined {
    return this.getRoom({ map, x: roomNumber, y: 0, z: 0 });
  }
}
