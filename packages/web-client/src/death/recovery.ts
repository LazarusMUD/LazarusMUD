/**
 * Death recovery (owner 2026-10-27): the client remembers where a character died and what it wore, walks to the room
 * before it, and offers "Pick Up All" / "Wear All" for the player to use once inside. Nothing here walks into the death
 * room: the player judges what is in it.
 *
 * What the engine does (`world/playerDeath.ts`, DLL `_CHECK_KILL_USER`): a death drops the purse and the items in the death
 * room and respawns the character at its recall room; there is no corpse. So "my body" is a room, and the gear to put back on
 * is what the client saw worn on the last `i` before the death.
 */
import { createContext, useCallback, useEffect, useRef, useSyncExternalStore } from "react";
import type { GameState, InventoryItem } from "@lazarus/automation/model/stream/game-state";
import { groundEntry, planLoot } from "@lazarus/automation/nav/loot";
import { exitLands, type RoomGraph } from "@lazarus/automation/model/stream/room-graph";
import { addDanger } from "../nav/danger.js";
import { shareSave, subscribeSavesPrefix } from "../storage/storeSync.js";
import { onForgotten, timesForgotten } from "../storage/worldReset.js";
import { gameNow } from "@lazarus/automation/model/gameClock";
import { givenName } from "@lazarus/automation/model/party";
import { lineCommand } from "@lazarus/automation/automation/passthrough";
import { parseOfflineMessage } from "@lazarus/automation/nav/offline";
import { CLOSE_QUIT, CLOSE_TO_LIST } from "../hooks/closeState.js";

export interface GearPiece {
  name: string;
  /** The `i` slot label ("Torso", "Weapon Hand"). */
  slot: string;
}

export interface DeathMarker {
  /** `map:room` of the death room. */
  room: string;
  roomName: string;
  at: number;
  /** What the character wore at the last `i` before dying. */
  gear: GearPiece[];
  /**
   * "hangup": not a death but a hang-up the game punished (engine world/hangup.ts `punishHangup`: items dropped in the room
   * stood in, HP taken), seen on the next entry (SYS-platform-beta/runner-hangup-gear-recovery). Absent: a death.
   */
  cause?: "hangup";
}

/**
 * The worn-gear snapshot as stored (and synced, part `gear`). `fresh` is false once a line that can change what is worn or
 * carried (`remove`, `drop`, `sell`…) went out after the `i` it came from: the hang-up check reads only a fresh one. A bare
 * array is the older shape, read as not fresh.
 */
interface GearSnapshot {
  gear: GearPiece[];
  fresh: boolean;
}

/** Key prefixes (+ the character's name), kept on the server too (`storage/serverSettings.ts`, parts `death` and `gear`). */
export const DEATH_KEY = "lazarusmud.death.";
export const GEAR_KEY = "lazarusmud.gear.";
const ORIGIN = {};
const WEAPON_SLOTS = new Set(["Weapon Hand", "Two handed"]);
/** Commands in flight at once is one: the next goes out when the game has answered the last. */
// cap: safety stall wait before giving up on recovery
const STALL_MS = 20_000;

function read<T>(key: string): T | null {
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : null;
  } catch {
    return null;
  }
}

function write(key: string, value: unknown | null): void {
  try {
    if (value === null) localStorage.removeItem(key);
    else localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Storage blocked: the marker lasts this page load only (the cache below).
  }
  // A marker or gear snapshot (set or cleared) goes to the server sync; a cleared one as null, so other devices clear too.
  if (key.startsWith(DEATH_KEY) || key.startsWith(GEAR_KEY)) shareSave(key, value, ORIGIN);
}

// ─── The marker store (read by the map, the travel overlay and the buttons) ───

const cache = new Map<string, DeathMarker | null>();
const listeners = new Set<() => void>();
const notify = () => listeners.forEach((l) => l());

// The server's copy (settings-sync-scope-rest): another device's death marker (or its clearing) replaces this page's.
subscribeSavesPrefix(DEATH_KEY, ORIGIN, (character, value) => {
  cache.set(character, value && typeof value === "object" ? (value as DeathMarker) : null);
  notify();
});
// reset-world: after a world reset the characters' stores are gone, and this page's copies with them.
onForgotten(() => {
  cache.clear();
  notify();
});

export function getDeathMarker(character: string): DeathMarker | null {
  if (!character) return null;
  if (!cache.has(character)) cache.set(character, read<DeathMarker>(DEATH_KEY + character));
  return cache.get(character) ?? null;
}

export function setDeathMarker(character: string, marker: DeathMarker | null): void {
  if (!character) return;
  cache.set(character, marker);
  write(DEATH_KEY + character, marker);
  notify();
}

/**
 * A character made anew under this name (the wizard's name entered the game) has no body anywhere: the marker and the worn-gear
 * snapshot of an earlier character of that name go (a reroll, a re-created name, a fresh server in the same browser).
 * SYS-platform-beta/companions-recover-phantom-body: s283's RECOVER offered "(your body)" from an s280-s282 test character.
 */
export function forgetDeath(character: string): void {
  if (!character) return;
  write(GEAR_KEY + character, null);
  write(PLAY_KEY + character, null);
  if (getDeathMarker(character)) setDeathMarker(character, null);
}

/** The name a creation submit will enter the game as (given + family, as the status line carries it), for `forgetDeath`. */
export function createdName(given: string, family: string): string {
  return `${given.trim()} ${family.trim()}`.trim();
}

export function useDeathMarker(character: string): DeathMarker | null {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => getDeathMarker(character),
  );
}

// ─── Pure planning ───

/** The gear in an `i` listing: every item with a slot label. */
export function wornGear(inventory: readonly InventoryItem[]): GearPiece[] {
  return inventory.flatMap((i) => (i.slot !== null ? [{ name: i.name, slot: i.slot }] : []));
}

/**
 * The lines that put the remembered gear back on: a weapon is wielded, anything else worn. Only what is carried unworn
 * now (the inventory's unslotted entries) and not already on.
 */
export function wearCommands(gear: readonly GearPiece[], inventory: readonly InventoryItem[]): string[] {
  const onNow = new Set(inventory.filter((i) => i.slot !== null).map((i) => i.name.toLowerCase()));
  const spare = new Map<string, number>();
  for (const i of inventory) if (i.slot === null) spare.set(i.name.toLowerCase(), (spare.get(i.name.toLowerCase()) ?? 0) + i.quantity);
  const out: string[] = [];
  for (const g of gear) {
    const key = g.name.toLowerCase();
    if (onNow.has(key) || (spare.get(key) ?? 0) <= 0) continue;
    spare.set(key, (spare.get(key) ?? 0) - 1);
    out.push(`${WEAPON_SLOTS.has(g.slot) ? "wield" : "wear"} ${g.name}`);
  }
  return out;
}

/** The pickups for everything on the floor: coins to the carry cap (weight known), every item but the room's known fixtures. */
export function pickupCommands(state: Pick<GameState, "itemsOnGround" | "weight" | "purse" | "currentRoomId">): string[] {
  const names = new Set(state.itemsOnGround.map((e) => groundEntry(e).name.toLowerCase()));
  return planLoot(state.itemsOnGround, names, new Map(), state.weight, state.purse, 100, fixturesIn(state.currentRoomId)).commands;
}

// ─── Room fixtures: items a GET here matched as nothing (SYS-platform-beta/client-pickup-all-refused) ───

/**
 * A room's placed items that can't be taken (Newhaven Village Entrance's newbie manual and large sign: not gettable, so
 * `remove_item_from_room` skips them and GET falls to the coin path's). The client can't
 * know that before trying (the game shows them like any item), so it learns it from that answer and keeps it per room.
 */
const FIXTURES_KEY = "lazarusmud.fixtures";
let fixtures: Record<string, string[]> | null = null;

function fixtureStore(): Record<string, string[]> {
  return (fixtures ??= read<Record<string, string[]>>(FIXTURES_KEY) ?? {});
}

export function fixturesIn(room: string | null): ReadonlySet<string> {
  return new Set(room ? fixtureStore()[room] ?? [] : []);
}

export function addFixture(room: string, name: string): void {
  const store = fixtureStore();
  const lower = name.toLowerCase();
  if (store[room]?.includes(lower)) return;
  store[room] = [...(store[room] ?? []), lower];
  write(FIXTURES_KEY, store);
  notify();
}

/** Test hook: forget the cached store (the next read goes back to storage). */
export function resetFixtureCache(): void {
  fixtures = null;
}

/**
 * The rooms to stop in for a body in `room`: every room with an exit into it, so a route to the nearest ends one room short
 * and never needs the death room itself. Empty when nothing on the map leads there.
 */
export function approachRooms(graph: RoomGraph, room: string): string[] {
  const out: string[] = [];
  for (const [key, node] of graph.rooms) {
    if (key !== room && node.exits.some((e) => exitLands(e) === room)) out.push(key);
  }
  return out;
}

// ─── Paced sending (a few lines at a time would trip the engine's typing limit) ───

/** What the pump reads to learn a fixture from a GET's answer. */
export type PumpView = Pick<GameState, "currentRoomId" | "getNoMatch" | "itemsOnGround">;

/**
 * One character's waiting recovery lines. Each open character's view owns one (`useRecoveryDriver`) and nothing is shared:
 * a queue for the whole page sent one character's gets and wears from another (SYS-platform-beta/recovery-buttons-wrong-character).
 */
export class RecoveryQueue {
  private lines: string[] = [];
  private waitLine = 0;
  private sentAt = 0;
  /** The `get <name>` awaiting its answer: the room and the no-match count when it went. */
  private pendingGet: { name: string; room: string; noMatch: number } | null = null;

  enqueue(commands: readonly string[]): void {
    this.lines.push(...commands);
  }

  /** Forgets everything waiting: the character was closed or its connection dropped, so nothing goes out on a later entry. */
  drop(): void {
    this.lines = [];
    this.waitLine = 0;
    this.sentAt = 0;
    this.pendingGet = null;
  }

  /** Sends the next queued line once the game has finished the last one; call on every state change. */
  pump(linesDone: number, send: (command: string) => number, now: number, view?: PumpView): void {
    const answered = linesDone >= this.waitLine;
    if (!answered && now - this.sentAt < STALL_MS) return;
    if (this.pendingGet && answered && view) learnFixture(this.pendingGet, view);
    this.pendingGet = null;
    const command = this.lines.shift();
    if (command === undefined) return;
    const get = /^get (.+)$/i.exec(command);
    this.pendingGet = get && view?.currentRoomId ? { name: get[1].toLowerCase(), room: view.currentRoomId, noMatch: view.getNoMatch } : null;
    this.waitLine = send(command);
    this.sentAt = now;
  }

  /** True while lines are still waiting to go. */
  get busy(): boolean {
    return this.lines.length > 0;
  }
}

/** Queues recovery lines for the character whose view this is (CharacterView provides it; Pick Up All and Wear All use it). */
export const RecoveryContext = createContext<(commands: readonly string[]) => void>(() => {});

/** A GET answered as no match while the item still lies here, in the same room: that item is a fixture. */
function learnFixture(get: { name: string; room: string; noMatch: number }, view: PumpView): void {
  if (view.getNoMatch <= get.noMatch || view.currentRoomId !== get.room) return;
  if (view.itemsOnGround.some((e) => groundEntry(e).name.toLowerCase() === get.name)) addFixture(get.room, get.name);
}

/**
 * The worn-gear snapshot from the latest `i` with anything worn, while no death is waiting to be recovered from. Framework-free:
 * the tab's driver and the offline runner (`headless/HeadlessClient.ts`, ADR-0027) both call it.
 */
export function noteWornGear(state: Pick<GameState, "characterName" | "hp" | "inventory">, hasMarker: boolean): void {
  const character = state.characterName;
  if (!character || hasMarker || state.hp <= 0) return;
  const gear = wornGear(state.inventory);
  if (gear.length > 0) write(GEAR_KEY + character, { gear, fresh: true } satisfies GearSnapshot);
}

function readSnapshot(character: string): GearSnapshot | null {
  const raw = read<GearPiece[] | GearSnapshot>(GEAR_KEY + character);
  if (Array.isArray(raw)) return { gear: raw, fresh: false };
  return raw && Array.isArray(raw.gear) ? { gear: raw.gear, fresh: raw.fresh === true } : null;
}

/** The gear worn at the last `i` with anything worn (fresh or not): what Wear All puts back on. */
export function snapshotGear(character: string): GearPiece[] {
  return readSnapshot(character)?.gear ?? [];
}

// ─── Hang-up recovery (SYS-platform-beta/runner-hangup-gear-recovery, owner s818) ───

/**
 * The commands that can take a piece off, or take a carried one away, without an `i` showing it: after one of these the
 * snapshot no longer says what is worn (engine command names, `shared/commandTable.ts`).
 */
const GEAR_COMMANDS: ReadonlySet<string> = new Set([
  "REMOVE", "UNREADY", "DROP", "GIVE", "SELL", "WEAR", "WIELD", "EQUIP", "ARM", "READY", "STASH", "HIDE",
]);
/** The same verbs in English, for a line the world's word set can't parse yet: a prefix of one of them counts. */
const GEAR_WORDS = ["remove", "unready", "drop", "give", "sell", "wear", "wield", "equip", "arm", "ready", "stash", "hide"];

/** Whether a sent line can change worn or carried gear behind the snapshot's back. Errs towards yes. */
export function changesGear(line: string, command: string | undefined): boolean {
  if (command !== undefined) return GEAR_COMMANDS.has(command);
  const word = line.trim().split(/\s+/)[0]?.toLowerCase() ?? "";
  return word.length >= 2 && GEAR_WORDS.some((w) => w.startsWith(word));
}

/** A line went out (typed or a runner's): one that can change gear makes the snapshot stale until the next `i`. */
export function noteSentLine(character: string, line: string): void {
  if (!character || !changesGear(line, lineCommand(line))) return;
  const snap = readSnapshot(character);
  if (snap?.fresh) write(GEAR_KEY + character, { gear: snap.gear, fresh: false } satisfies GearSnapshot);
}

/** Where the character is while in the game, kept per character on this device; gone after a clean end. */
export interface InPlay {
  /** `map:room`. */
  room: string;
  roomName: string;
  hp: number;
  at: number;
}

export const PLAY_KEY = "lazarusmud.inplay.";

export function getInPlay(character: string): InPlay | null {
  return character ? read<InPlay>(PLAY_KEY + character) : null;
}

export function setInPlay(character: string, record: InPlay | null): void {
  if (character) write(PLAY_KEY + character, record);
}

/**
 * The autopilot's last run, as the card the player entered from showed it: the runner hung up where it stood (`leftIn`,
 * engine net/server/events.ts), left by `quit`, or is still going (a take-over). Held for the next entry, which puts it in the
 * in-play record before the check reads it: a hang-up's room and HP, else no record (the tab's own is older than the run).
 */
export interface CardEnd {
  running: boolean;
  quit: boolean;
  leftIn?: { room?: string; roomName: string; hp: number };
}
/**
 * One waiting word per character, by its given name: several characters are open in one page, and one slot for the page gave
 * a card's run to whichever character's entry was checked next (SYS-platform-beta/wrong-character-sweep).
 */
const pendingCards = new Map<string, { end: CardEnd; at: number }>();
const cardKey = (name: string): string => givenName(name).toLowerCase();
/** How long a card's word waits for the entry it was entered from. */
// cap: engineering wait from the card's Enter to the game's first frame
const CARD_WAIT_MS = 60_000;

/** `name`: the character the card is for, as the lobby or the game spells it. */
export function noteOfflineCard(name: string, end: CardEnd, now: number): void {
  for (const [k, c] of pendingCards) if (now - c.at >= CARD_WAIT_MS) pendingCards.delete(k);
  pendingCards.set(cardKey(name), { end, at: now });
}

/** The card `character` was entered from, once, while its word still waits. */
function takeCard(character: string, now: number): CardEnd | null {
  const key = cardKey(character);
  const card = pendingCards.get(key);
  if (!card) return null;
  pendingCards.delete(key);
  return now - card.at < CARD_WAIT_MS ? card.end : null;
}

/** The in-play record a card's run leaves: the hang-up's place, or none. */
export function cardRecord(end: CardEnd, now: number): InPlay | null {
  if (end.running || end.quit || !end.leftIn?.room) return null;
  return { room: end.leftIn.room, roomName: end.leftIn.roomName, hp: end.leftIn.hp, at: now };
}

/** What the hang-up check reads on an entry (all as the first `i` after it found them). */
export interface HangupView {
  record: InPlay | null;
  /** The server resumed the held character (reconnect grace): no hang-up happened. Null: not known. */
  rejoined: boolean | null;
  snapshot: GearSnapshot | null;
  hasMarker: boolean;
  inventory: readonly InventoryItem[];
  hp: number;
  room: string | null;
}

/**
 * Whether this entry follows a punished hang-up, and the marker for it. Every leg must hold, so a quiet logoff, a grace
 * resume, an unpunished hang-up (PUNHUP NONE) or gear changed since the last `i` never makes one: a record left from play
 * (no clean end), a fresh entry, a fresh snapshot, a worn piece no longer worn, and the character hurt below the record or
 * standing somewhere else (moved to the exit room, or killed by the hang-up and respawned).
 */
export function hangupMarker(v: HangupView, now: number): DeathMarker | null {
  const { record, snapshot } = v;
  if (!record || v.rejoined !== false || v.hasMarker || !snapshot?.fresh || snapshot.gear.length === 0) return null;
  const worn = new Map<string, number>();
  for (const i of v.inventory) if (i.slot !== null) worn.set(i.name.toLowerCase(), (worn.get(i.name.toLowerCase()) ?? 0) + 1);
  let missing = false;
  for (const g of snapshot.gear) {
    const n = worn.get(g.name.toLowerCase()) ?? 0;
    if (n > 0) worn.set(g.name.toLowerCase(), n - 1);
    else missing = true;
  }
  if (!missing) return null;
  const hurt = v.hp < record.hp;
  const elsewhere = v.room !== null && v.room !== record.room;
  if (!hurt && !elsewhere) return null;
  return { room: record.room, roomName: record.roomName, at: now, gear: snapshot.gear, cause: "hangup" };
}

/** How long an entry's check waits for its `i` reply and the server's answer before it gives the check up. */
// cap: engineering wait for the entry prime's `i` reply
export const ENTRY_CHECK_MS = 30_000;

/**
 * The per-connection side of the hang-up check, framework-free (the tab's driver and `headless/HeadlessClient.ts`). A new
 * connection waits for its first `i` reply (the entry prime sends one: CharacterView primeRef) and the resume answer, runs
 * `hangupMarker` once, and only then lets the snapshot and the in-play record follow the game again, so neither is
 * overwritten by what the hang-up left before the check reads it.
 */
export class HangupWatch {
  private socket: unknown = null;
  private waiting = false;
  private seenAt = 0;
  private startedAt = 0;
  private rejoined: boolean | null = null;
  /** The record and snapshot as the entry found them, before this connection's play rewrites either. */
  private pre: { record: InPlay | null; snapshot: GearSnapshot | null } | null = null;
  /** What the entry's first `i` showed. */
  private first: { inventory: readonly InventoryItem[]; hp: number; room: string | null } | null = null;
  /**
   * The `inventorySeen` the snapshot was last taken at (null before the first update). The snapshot is taken only from a new
   * `i` reply: an HP or room change re-running this must never turn a stale snapshot fresh again from the old list.
   */
  private gearSeen: number | null = null;
  /** `timesForgotten` at the last update: what was read before a world reset is the old character's. */
  private forgot = timesForgotten();

  /**
   * A connection entered the game: the check reads the first `i` reply after `inventorySeen` (the count before the entry's
   * prime). `update` calls it itself on a new socket; a client that knows the count from before the entry calls it first.
   */
  begin(socket: unknown, inventorySeen: number, now: number, rejoinedKnown?: boolean): void {
    this.socket = socket;
    this.waiting = socket !== null;
    this.seenAt = inventorySeen;
    this.startedAt = now;
    this.rejoined = rejoinedKnown ?? null;
    this.pre = null;
    this.first = null;
  }

  /** The server's answer: this connection resumed the held character (or not). */
  setRejoined(socket: unknown, rejoined: boolean): void {
    if (socket === this.socket || this.socket === null) this.rejoined = rejoined;
  }

  /**
   * Every state change. `socket` is the live connection (null when none); `rejoinedKnown` gives the answer up front (a client
   * with no grace resume says false). The snapshot and the in-play record follow play throughout; the check reads the copies
   * taken when the entry was first seen. Returns the marker set, if this call set one.
   */
  update(state: Pick<GameState, "characterName" | "hp" | "inventory" | "inventorySeen" | "currentRoomId" | "roomName">,
    socket: unknown, now: number, rejoinedKnown?: boolean): DeathMarker | null {
    const character = state.characterName;
    if (socket !== this.socket) this.begin(socket, state.inventorySeen, now, rejoinedKnown);
    if (!character || socket === null) return null;
    let marker: DeathMarker | null = null;
    if (this.forgot !== timesForgotten()) {
      // The stores were emptied under this connection: no record to check, and this character's own `i` is noted again.
      this.forgot = timesForgotten();
      if (this.pre) this.pre = { record: null, snapshot: null };
      if (state.inventorySeen > 0) this.gearSeen = -1;
    }
    if (this.waiting) {
      if (this.pre === null) {
        let record = getInPlay(character);
        const card = takeCard(character, now);
        if (card) record = cardRecord(card, now);
        this.pre = { record, snapshot: readSnapshot(character) };
      }
      if (this.first === null && state.inventorySeen !== this.seenAt && state.inventorySeen !== 0) {
        this.first = { inventory: state.inventory, hp: state.hp, room: state.currentRoomId };
      }
      if (now - this.startedAt >= ENTRY_CHECK_MS) this.waiting = false; // no `i` or no answer in time: no check
      else if (this.first && this.rejoined !== null) {
        this.waiting = false;
        marker = hangupMarker({
          record: this.pre.record, rejoined: this.rejoined, snapshot: this.pre.snapshot,
          hasMarker: getDeathMarker(character) !== null, ...this.first,
        }, now);
        if (marker) setDeathMarker(character, marker);
      }
    }
    if (this.gearSeen === null) this.gearSeen = state.inventorySeen; // what the state held before this watch: not a new `i`
    else if (state.inventorySeen !== this.gearSeen) {
      this.gearSeen = state.inventorySeen;
      noteWornGear(state, getDeathMarker(character) !== null);
    }
    const room = state.currentRoomId;
    if (room && state.hp > 0) {
      const was = getInPlay(character);
      if (!was || was.room !== room || was.hp !== state.hp) setInPlay(character, { room, roomName: state.roomName, hp: state.hp, at: now });
    }
    return marker;
  }
}

/**
 * A death was seen (counted in `sessionDeaths`): the death room becomes learned danger (routes go
 * round it, nav/danger.ts) and the marker the map and the "your body" destination read. Returns the marker, or null with no
 * death room known. Framework-free, as `noteWornGear`.
 */
export function noteDeath(state: Pick<GameState, "characterName" | "deathRoom" | "deathRoomName">, now: number): DeathMarker | null {
  const character = state.characterName;
  if (!character || !state.deathRoom) return null;
  addDanger(character, state.deathRoom, "where you died", now);
  const marker: DeathMarker = { room: state.deathRoom, roomName: state.deathRoomName, at: now, gear: snapshotGear(character) };
  setDeathMarker(character, marker);
  return marker;
}

/**
 * Mounted once beside the game: keeps the worn-gear snapshot (from each `i`, until a death is being recovered from), writes
 * the marker when a death is seen, and sends this character's queued recovery lines one at a time. Returns what queues them
 * (`RecoveryContext`); with no connection a press queues nothing.
 */
export function useRecoveryDriver(state: GameState, send: (command: string) => number, ws: WebSocket | null): (commands: readonly string[]) => void {
  const character = state.characterName;
  const marker = useDeathMarker(character);
  const sendRef = useRef(send);
  sendRef.current = send;
  const stateRef = useRef(state);
  stateRef.current = state;
  const watch = useRef<HangupWatch | null>(null);
  watch.current ??= new HangupWatch();

  // The snapshot (the latest `i` with anything worn, while no death is waiting to be recovered from), the in-play record,
  // and on a fresh entry the hang-up check (`HangupWatch`).
  useEffect(() => {
    watch.current!.update(state, ws, gameNow());
  }, [character, marker, ws, state.inventorySeen, state.currentRoomId, state.hp]); // eslint-disable-line react-hooks/exhaustive-deps

  // The server's word on the entry (the `offline` status's `rejoined`, as Travel's reload resume reads it), and a clean end:
  // a completed quit (CLOSE_QUIT), a server logoff to the list (CLOSE_TO_LIST) or any `closing` line leave no record behind.
  useEffect(() => {
    if (!ws) return;
    const onMessage = (event: MessageEvent) => {
      const msg = parseOfflineMessage(event.data);
      if (msg?.op === "status") {
        watch.current!.setRejoined(ws, !!msg.status.rejoined);
        watch.current!.update(stateRef.current, ws, gameNow());
      }
      if (typeof event.data === "string" && event.data.includes('"closing"')) {
        try {
          if ((JSON.parse(event.data) as { type?: unknown }).type === "closing") setInPlay(stateRef.current.characterName, null);
        } catch {
          // Not a frame of ours.
        }
      }
    };
    const onClose = (event: CloseEvent) => {
      if (event.code === CLOSE_QUIT || event.code === CLOSE_TO_LIST) setInPlay(stateRef.current.characterName, null);
    };
    ws.addEventListener("message", onMessage);
    ws.addEventListener("close", onClose);
    return () => {
      ws.removeEventListener("message", onMessage);
      ws.removeEventListener("close", onClose);
    };
  }, [ws]);

  const deaths = useRef(state.sessionDeaths);
  useEffect(() => {
    if (state.sessionDeaths > deaths.current) noteDeath(state, gameNow());
    deaths.current = state.sessionDeaths;
  }, [state.sessionDeaths]); // eslint-disable-line react-hooks/exhaustive-deps

  const queueRef = useRef<RecoveryQueue | null>(null);
  queueRef.current ??= new RecoveryQueue();
  const pump = useCallback(() => {
    queueRef.current!.pump(stateRef.current.linesDone, (c) => sendRef.current(c), gameNow(), stateRef.current);
  }, []);
  // Before the pump's effect: a connection that ended (or this view closing) takes its waiting lines with it.
  useEffect(() => () => queueRef.current!.drop(), [ws]);
  useEffect(pump, [pump, state.linesDone]);
  return useCallback((commands) => {
    if (!ws) return;
    queueRef.current!.enqueue(commands);
    pump();
  }, [ws, pump]);
}
