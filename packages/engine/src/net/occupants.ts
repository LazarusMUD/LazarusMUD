import { avatarsOn } from "../platform/avatarsFolder.js";
import type { Player } from "../types/player.js";
import type { MonsterInstance } from "../types/world.js";
import type { GameData } from "../types/templates.js";
import { roomKey } from "../types/templates.js";
import type { WorldState } from "../world/state.js";
import { charmedTag, evilStar, roomOccupants } from "../commands/look.js";
import { canSee } from "../commands/light.js";
import { givenName } from "../player/names.js";
import { SettleSweep, abilityCacheChecking } from "./settleSweep.js";
import { mayAttack } from "../combat/targetSelect.js";
import type { AvatarLook, OccupantsMessage } from "@lazarus/protocol/messages";

type Occupants = Omit<OccupantsMessage, "type">;
interface Entry {
  key: string;
  name: string;
  player: boolean;
  /** The monster listed. Its number is reissued once it is gone (world/spawn.ts free list), so the key alone can't tell it apart. */
  mon?: MonsterInstance;
}

/**
 * The client's view of the player's room (client-ui-spec §6.4). It never knows more than the
 * terminal has told the player. No new game rules: a room view uses the same light gate and
 * `roomOccupants` that `displayRoom` uses for the "Also here:" line, and the names that line prints (a player's evil star, a bare "*", included, as the line shows it when the entry was made).
 *
 * Between room views the list follows only what the terminal announces: someone visible arriving
 * (a move, a login, a monster wandering in or respawning, all of which print a line) or leaving
 * (a move, a death, a logout or hang-up). A change that prints nothing to this player is held
 * back until their next room view: a player hiding or stepping out of hiding, a light change, a
 * hidden player slipping out, and an arrival that printed nothing to the room (a teleport, a login,
 * a quiet sneak, an exit with no arrival line, a bare-colour spawn: the site marks it with
 * `WorldState.enterRoom(.., unannounced)` / `markUnannouncedMonster`; SYS-platform-beta/panel-unheard-arrivals,
 * owner 2026-11-16, ADR-0021), and likewise a departure that printed nothing to the room left (a teleport, an eviction,
 * a suicide, a quiet sneak out, an exit with no departure line, a silent monster removal: `enterRoom(.., silentLeave)` /
 * `removeMonster(.., silent)`; SYS-platform-beta/panel-unheard-departures). A new silent way into or out of a room must mark it too.
 */
export class OccupantsView {
  private known: Entry[] = [];
  private room: string | null = null;
  /** Everyone physically in the room at the last view or settle, and whether the player could see them. */
  private present = new Map<string, boolean>();
  /**
   * The monster under each monster key of `present` (SYS-platform-beta/occupants-dead-permnpc-listed): a dead monster's number can
   * go to a new one before the next settle (a permNpc's room makes its monster again once its death clears specAlive), and the
   * same number in the same room is a death and an arrival, not "nothing changed".
   */
  private who = new Map<string, MonsterInstance>();
  /** The last look sent per listed player (`lookOf`). */
  private looks = new Map<string, AvatarLook | null>();
  /**
   * SYS-platform-beta/party-sneak-member-seen-acting (owner s706, fix A; ADR-0021): players a room line printed to this player
   * showed acting (or acted on) since the last settle (`heardActing`). One the list holds back (a quiet sneak-in, a hider who stepped out) joins it at
   * the next settle when still here and visible: the terminal has now shown them in the room.
   */
  private named: Set<string> | null = null;

  constructor(
    private readonly world: WorldState,
    private readonly gameData: GameData,
  ) {}

  /** The player just got a room view of their own room: the list is exactly its "Also here:" line. */
  viewed(player: Player, sweep = this.sweep()): void {
    const lit = this.lit(player, sweep);
    if (lit) {
      const { players, monsters } = roomOccupants(this.world, player.id, player.room, sweep.seesHidden(player), sweep.playersInChannelOrder(player.room));
      this.known = [
        ...players.map((p) => ({ key: `p:${p.id}`, name: givenName(p) + (evilStar(this.world, player, p) ? "*" : ""), player: true })),
        // The name as the "Also here:" line prints it, the viewer's " (Charmed)" tag included (an arrival line prints the bare name).
        ...monsters.map((m) => ({ key: `m:${m.instanceId}`, name: m.name + charmedTag(m, player.id), player: false, mon: m })),
      ];
    } else {
      this.known = [];
    }
    this.room = roomKey(player.room);
    this.named = null;
    this.present = this.snapshot(player, lit, sweep, (this.who = new Map()));
  }

  /**
   * A room line just printed to this player showed player `key` (`p:<id>`) acting or acted on in the room: the call site that
   * printed it names them by id (net/server broadcastToRoom `acted`, CommandContext.heardActing), never by scanning the text, so
   * a name inside said, emoted or scripted text lists nobody (party-sneak-member-seen-acting). Noted only while the list lacks
   * them; `settle` decides.
   */
  heardActing(key: string): void {
    for (const e of this.known) if (e.key === key) return;
    (this.named ??= new Set()).add(key);
  }

  /**
   * The player is in this room but the terminal has shown nobody: a new character's entry prints the status sheet, not the
   * room (SYS-character-creation/entry-output). The list starts empty and then follows announced arrivals and departures.
   */
  entered(player: Player, sweep = this.sweep()): void {
    this.known = [];
    this.room = roomKey(player.room);
    this.named = null;
    this.present = this.snapshot(player, this.lit(player, sweep), sweep, (this.who = new Map()));
  }

  /** Fold in the announced arrivals and departures since the last call; returns the current list. A server-wide sweep passes its `SettleSweep`. */
  settle(player: Player, sweep?: SettleSweep): Occupants {
    if (roomKey(player.room) !== this.room) {
      // Moved without a view of the new room: show nobody until one arrives.
      this.known = [];
      this.room = null;
      this.named = null;
      this.present.clear();
      this.who.clear();
      return this.list(player, sweep ?? this.sweep());
    }
    const sw = sweep ?? this.sweep();
    const lit = this.lit(player, sw);
    // PERF-1: the same room as last time folds to nothing (every known entry kept, nothing new): skip the work. PERF-6
    // (perf-settle-scope, option B): compared in place, so the common unchanged case builds no snapshot.
    if (!this.named && this.unchanged(player, lit, sw)) return this.list(player, sw);
    const who = new Map<string, MonsterInstance>();
    const now = this.snapshot(player, lit, sw, who);
    // A departure that printed nothing to the room is held back like a hider slipping out (panel-unheard-departures). A listed
    // monster whose number now names another has left; one gone from the world left by a death, whose line goes to the whole
    // room, so it goes even when the player couldn't see at the last settle (blinded mid-fight; occupants-dead-permnpc-listed).
    const here = roomKey(player.room);
    this.known = this.known.filter((e) => {
      if (this.world.departureSilent(e.key, here)) return true;
      if (!e.player && this.world.getMonster(e.mon!.instanceId) !== e.mon) return false;
      return (now.has(e.key) && (e.player || who.get(e.key) === e.mon)) || !this.present.get(e.key);
    });
    const knownKeys = new Set(this.known.map((e) => e.key));
    for (const [key, visible] of now) {
      // An arrival that printed nothing to the room is held back like a hider stepping out (panel-unheard-arrivals); a new
      // monster under a number seen here before is an arrival too.
      const fresh = !this.present.has(key) || this.who.get(key) !== who.get(key);
      if (visible && fresh && !knownKeys.has(key) && !this.world.arrivalUnannounced(key)) this.known.push(this.entry(key, player));
    }
    // party-sneak-member-seen-acting: a held-back player a room line has since shown acting joins, if still here and
    // visible (a `hide`-hidden one stays off, as the room view would leave them).
    if (this.named) {
      for (const key of this.named) if (now.get(key) && !this.known.some((e) => e.key === key)) this.known.push(this.entry(key, player));
      this.named = null;
    }
    this.present = now;
    this.who = who;
    return this.list(player, sw);
  }

  /**
   * SYS-platform-beta/perf-settle-scope shadow check: what `settle` would return now, or null when it would also change the
   * view's own state (room, presence, list). Changes nothing (looks are read, not stored).
   */
  probe(player: Player, sweep: SettleSweep): Occupants | null {
    if (this.named) return null;
    if (roomKey(player.room) !== this.room) return this.room === null && this.known.length === 0 && this.present.size === 0 ? this.list(player, sweep, true) : null;
    return this.unchanged(player, this.lit(player, sweep), sweep) ? this.list(player, sweep, true) : null;
  }

  /** `probe`: build the list without touching the looks kept (`lookOf`). */
  private list(player: Player, sweep: SettleSweep, probe = false): Occupants {
    // load-occupants-crowd-quadratic: the same list as last time (same entries, presence, looks, hostility, target) is returned
    // as the same object, so a crowded room's listeners neither rebuild nor re-compare it (Session.syncOccupants: `occ === sent`).
    // `known` is replaced on every change but `push`ed on an arrival, so its length is part of the key; `present` is replaced.
    const last = this.last;
    const avatars = avatarsOn();
    if (!probe && last && last.known === this.known && last.len === this.known.length && last.present === this.present
      && last.avatars === avatars && last.target === player.combatTarget && this.sameDerived(player, sweep, last)) {
      if (abilityCacheChecking()) {
        this.last = null;
        const fresh = JSON.stringify(this.list(player, sweep, true));
        this.last = last;
        if (fresh !== JSON.stringify(last.out)) throw new Error(`OccupantsView: stale reused list for ${player.name}: ${JSON.stringify(last.out)} vs ${fresh}`);
      }
      return last.out;
    }
    const monsters = this.known.filter((e) => !e.player);
    const players = this.known.filter((e) => e.player);
    const out: Occupants = {
      players: players.map((e) => e.name),
      ...(avatars ? { looks: players.map((e) => this.lookOf(e.key, sweep, probe)) } : {}),
      monsters: monsters.map((e) => e.name),
      hostile: monsters.flatMap((e, i) => (this.hostileAt(e, player) ? [i] : [])),
    };
    // load-occupants-crowd-quadratic: a Set, not players.some per kept look (that was N^2 per settle, N^3 per crowded line).
    if (!probe && this.looks.size) {
      const listed = new Set<string>();
      for (const e of players) listed.add(e.key);
      for (const key of this.looks.keys()) if (!listed.has(key)) this.looks.delete(key);
    }
    // The player's own attack target, only while it is on the list the terminal showed them.
    const target = player.combatTarget === null ? undefined : this.world.getMonster(player.combatTarget);
    const fighting = target ? monsters.findIndex((e) => e.mon === target) : -1;
    if (fighting >= 0) out.fighting = fighting;
    if (!probe) {
      this.last = { known: this.known, len: this.known.length, present: this.present, avatars, target: player.combatTarget, players, monsters, out };
    }
    return out;
  }

  private last: {
    known: Entry[]; len: number; present: Map<string, boolean>; avatars: boolean; target: number | null;
    players: Entry[]; monsters: Entry[]; out: Occupants;
  } | null = null;

  private hostileAt(e: Entry, player: Player): boolean {
    // The listed monster itself, while it lives (not another under its reissued number).
    const m = e.mon && this.world.getMonster(e.mon.instanceId) === e.mon ? e.mon : undefined;
    const template = m && this.gameData.monsters.get(m.templateId);
    return !!(m && template && mayAttack(m, template, player));
  }

  /** The parts of the last list read from outside the view: each listed player's look and each monster's hostility. */
  private sameDerived(player: Player, sweep: SettleSweep, last: NonNullable<OccupantsView["last"]>): boolean {
    const looks = last.out.looks;
    if (looks) for (let i = 0; i < last.players.length; i++) if (this.lookOf(last.players[i]!.key, sweep) !== looks[i]) return false;
    const hostile = last.out.hostile;
    let h = 0;
    for (let i = 0; i < last.monsters.length; i++) {
      if (this.hostileAt(last.monsters[i]!, player)) { if (hostile[h] !== i) return false; h++; }
    }
    return h === hostile.length;
  }

  /**
   * What `look <player>` would show of a listed player (avatar-others-look). Refreshed (so gear changes resend) only while they
   * are here and visible, when the player could look at them; one held back on the list (hidden or slipped out unannounced)
   * keeps the look last sent, so nothing reaches the client that a `look` couldn't.
   */
  private lookOf(key: string, sweep: SettleSweep, probe = false): AvatarLook | null {
    const p = this.present.get(key) ? this.world.getPlayer(Number(key.slice(2))) : undefined;
    if (p && probe) return sweep.othersLook(p);
    if (p) this.looks.set(key, sweep.othersLook(p));
    return this.looks.get(key) ?? null;
  }

  /** A one-off sweep for a call outside a server-wide one. */
  private sweep(): SettleSweep {
    return new SettleSweep(this.world, this.gameData, "rooms");
  }

  private lit(player: Player, sweep: SettleSweep): boolean {
    const room = this.world.getRoom(player.room);
    return !!room && !player.blind && canSee(sweep.lightLevel(player, room.template));
  }

  /** Whether `snapshot` would equal `present`, compared in place (no Map built; PERF-6 option B). */
  private unchanged(player: Player, lit: boolean, sweep: SettleSweep): boolean {
    const at = player.room;
    const present = this.present;
    let n = 0;
    const sees = sweep.seesHidden(player);
    for (const p of sweep.playersIn(at)) {
      if (p.id === player.id) continue;
      n++;
      if (present.get(playerKey(p.id)) !== (lit && (!p.hidden || sees))) return false;
    }
    const room = this.world.getRoom(at);
    if (room) {
      for (const id of room.monsters) {
        const m = id === null ? undefined : this.world.getMonster(id);
        if (!m) continue;
        n++;
        const key = monsterKey(m.instanceId);
        if (present.get(key) !== lit || this.who.get(key) !== m) return false;
      }
    }
    return n === present.size;
  }

  /** Everyone in the room but the player, hidden or not, keyed to whether the player can see them; `who` gets each monster. */
  private snapshot(player: Player, lit: boolean, sweep: SettleSweep, who: Map<string, MonsterInstance>): Map<string, boolean> {
    const at = player.room;
    const out = new Map<string, boolean>();
    const sees = sweep.seesHidden(player); // the see-hidden viewer is shown hiders too (`_DISPLAY_ROOM_DESC`)
    for (const p of sweep.playersIn(at)) {
      if (p.id === player.id) continue;
      out.set(playerKey(p.id), lit && (!p.hidden || sees));
    }
    for (const m of this.world.monstersInRoom(at)) {
      const key = monsterKey(m.instanceId);
      out.set(key, lit);
      who.set(key, m);
    }
    return out;
  }

  private entry(key: string, viewer: Player): Entry {
    const id = Number(key.slice(2));
    if (key.startsWith("p:")) {
      const p = this.world.getPlayer(id)!;
      return { key, name: givenName(p) + (evilStar(this.world, viewer, p) ? "*" : ""), player: true };
    }
    const mon = this.world.getMonster(id)!;
    return { key, name: mon.name, player: false, mon };
  }
}

/** The snapshot keys, built once per id (every session's snapshot on every settle asked for them; PERF-1). */
const playerKeys = new Map<number, string>();
const monsterKeys = new Map<number, string>();
function playerKey(id: number): string {
  let k = playerKeys.get(id);
  if (k === undefined) {
    if (playerKeys.size > 20000) playerKeys.clear();
    playerKeys.set(id, (k = `p:${id}`));
  }
  return k;
}
function monsterKey(id: number): string {
  let k = monsterKeys.get(id);
  if (k === undefined) {
    if (monsterKeys.size > 20000) monsterKeys.clear();
    monsterKeys.set(id, (k = `m:${id}`));
  }
  return k;
}
