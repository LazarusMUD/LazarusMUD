/**
 * Secret exits on the map (`SYS-platform-beta/client-map-secrets-found`, `mmud/docs/systems/client-map.md` §6). The
 * client may restyle what the game said, never reveal what it didn't (ADR-0021): an exit the game can leave off a room's obvious-exits line is drawn only once this character has seen it there, been told they found it, or walked
 * through it. A room reachable only through such an exit stays off the map until then. The route finder is untouched
 * (ruling (a), 2026-11-01): destinations and loops may still go through them.
 */

import { onForgotten } from "../storage/worldReset.js";
import { useSyncExternalStore } from "react";
import { exitDirection } from "../actions/filter.js";
import type { RoomExit, RoomGraph, RoomNode } from "@lazarus/automation/model/stream/room-graph";
import { SKIP_EXIT_TYPES } from "@lazarus/automation/model/stream/rooms-layout";
import { shareSave, subscribeSavesPrefix } from "../storage/storeSync.js";

/**
 * Whether the game can leave this exit off the exits line: its DAT state hides it (`rooms-layout.ts` hiddenByDefault,
 * after the engine's isExitVisible). Every other exit is listed whenever the room is shown.
 */
export const isSecretExit = (exit: Pick<RoomExit, "hidden">) => exit.hidden === true;

/** The key a found exit is stored under: the room and the exit's direction. */
export const foundKey = (roomKey: string, direction: string) => `${roomKey}:${direction.toLowerCase()}`;

/**
 * The direction a successful SEARCH reports (engine `commands/search.ts`; role `foundExit`, read by the world's own lines),
 * lower-case as `RoomExit.direction` lower-cased.
 */
export { foundExitDirection } from "@lazarus/automation/nav/searchFinds";

/**
 * The secret exits of `room` the game has just shown: those named on its exits line (each entry's direction word,
 * `actions/filter.ts` exitDirection) or reported by a search. Returns their found keys.
 */
export function secretsShown(room: RoomNode, exitsLine: readonly string[], searched: readonly string[]): string[] {
  const dirs = new Set(searched);
  for (const text of exitsLine) {
    const d = exitDirection(text);
    if (d) dirs.add(d.resolvesTo.toLowerCase());
  }
  return room.exits.filter((e) => isSecretExit(e) && dirs.has(e.direction.toLowerCase())).map((e) => foundKey(room.key, e.direction));
}

/**
 * Exit types whose live state can take them off the exits line in play, whatever the DAT says: a trap exit (9, the trap
 * verbs) and a message guard (0x10, the relock kick) (`SYS-platform-beta/client-map-secret-live-state`). The map follows
 * the last exits line this character saw for them. A found hidden exit (6) stays drawn: the player knows to search it.
 */
const LIVE_EXIT_TYPES = new Set([9, 0x10]);

/** How a gone exit is stored in the found set: its found key with this mark in front. */
const GONE = "-";

/**
 * The live-state exits of `room` the game left off the exits line it just showed (and no search reported). Only when a
 * line was shown: a room view without one says nothing about its exits. Returns their found keys.
 */
export function liveExitsGone(room: RoomNode, exitsLine: readonly string[], searched: readonly string[]): string[] {
  if (exitsLine.length === 0) return [];
  const dirs = new Set(searched);
  for (const text of exitsLine) {
    const d = exitDirection(text);
    if (d) dirs.add(d.resolvesTo.toLowerCase());
  }
  return room.exits.filter((e) => LIVE_EXIT_TYPES.has(e.exitType) && !dirs.has(e.direction.toLowerCase())).map((e) => foundKey(room.key, e.direction));
}

/**
 * The live-state exits of `room` the game has just shown (listed, or reported by a search): they clear a gone mark,
 * whether or not the DAT hides them.
 */
export function liveExitsShown(room: RoomNode, exitsLine: readonly string[], searched: readonly string[]): string[] {
  const dirs = new Set(searched);
  for (const text of exitsLine) {
    const d = exitDirection(text);
    if (d) dirs.add(d.resolvesTo.toLowerCase());
  }
  return room.exits.filter((e) => LIVE_EXIT_TYPES.has(e.exitType) && dirs.has(e.direction.toLowerCase())).map((e) => foundKey(room.key, e.direction));
}

/** Whether the map may draw this exit for a character who has found `found`: not gone, and found if it is secret. */
export function exitDrawable(room: RoomNode, exit: RoomExit, found: ReadonlySet<string>): boolean {
  const key = foundKey(room.key, exit.direction);
  if (found.has(GONE + key)) return false;
  return !isSecretExit(exit) || found.has(key);
}

/** Rooms nothing leads into (entered by teleport, spell or the game's own moves): roots of the map, never hidden. */
const unenteredCache = new WeakMap<RoomGraph, string[]>();
function unentered(graph: RoomGraph): string[] {
  let roots = unenteredCache.get(graph);
  if (roots) return roots;
  const entered = new Set<string>();
  for (const room of graph.rooms.values()) {
    for (const e of room.exits) if (!SKIP_EXIT_TYPES.has(e.exitType) && e.destKey !== room.key) entered.add(e.destKey);
  }
  roots = [...graph.rooms.values()].filter((r) => r.mark === "square" || !entered.has(r.key)).map((r) => r.key);
  unenteredCache.set(graph, roots);
  return roots;
}

/**
 * Whether a map draws a room: every room but those behind a secret exit not yet found (`shown`, from shownRooms; absent = all).
 * The one rule for every interface's map, small and large (SYS-platform-beta/vellum-map-whole, owner s801: "Show everything").
 */
export const roomShownBy =
  (shown: ReadonlySet<string> | undefined) =>
  (key: string): boolean =>
    !shown || shown.has(key);

/**
 * The rooms the map may show: every room reachable from the town squares, the rooms nothing leads into and the
 * player's own room, through exits the map may draw. What is left lies behind a secret exit not yet found.
 */
export function shownRooms(graph: RoomGraph, found: ReadonlySet<string>, here: string | null): Set<string> {
  const seen = new Set<string>();
  const queue = [...unentered(graph), ...(here ? [here] : [])];
  for (const k of queue) seen.add(k);
  for (let i = 0; i < queue.length; i++) {
    const room = graph.rooms.get(queue[i]);
    if (!room) continue;
    for (const e of room.exits) {
      if (SKIP_EXIT_TYPES.has(e.exitType) || seen.has(e.destKey) || !graph.rooms.has(e.destKey)) continue;
      if (!exitDrawable(room, e, found)) continue;
      seen.add(e.destKey);
      queue.push(e.destKey);
    }
  }
  return seen;
}

// ─── The found-exit store, per character (next to the travel settings, `nav/travelStore.ts`) ───

/** The store's key prefix (+ the lower-cased name): kept on the server too (`storage/serverSettings.ts`, part `found`). */
export const FOUND_KEY = "lazarusmud.found-exits.";
const KEY = FOUND_KEY;
const cache = new Map<string, ReadonlySet<string>>();
const listeners = new Set<() => void>();
const ORIGIN = {};
const parseFound = (list: unknown): Set<string> => new Set(Array.isArray(list) ? list.filter((x): x is string => typeof x === "string") : []);

// The server's copy (settings-sync-scope-rest): another device's found exits replace this page's.
subscribeSavesPrefix(KEY, ORIGIN, (who, value) => {
  cache.set(who, parseFound(value));
  listeners.forEach((l) => l());
});
// reset-world: after a world reset the characters' stores are gone, and this page's copies with them.
onForgotten(() => {
  cache.clear();
  listeners.forEach((l) => l());
});
const EMPTY: ReadonlySet<string> = new Set();
const owner = (character: string) => character.trim().toLowerCase();

export function getFoundExits(character: string): ReadonlySet<string> {
  const who = owner(character);
  if (!who) return EMPTY;
  let set = cache.get(who);
  if (!set) {
    try {
      const raw = localStorage.getItem(KEY + who);
      set = parseFound(raw ? JSON.parse(raw) : []);
    } catch {
      set = new Set();
    }
    cache.set(who, set);
  }
  return set;
}

/**
 * Adds found exits for the character, and marks `gone` the live-state exits it was last shown without (`liveExitsGone`);
 * a found exit loses its gone mark. A new set (and a re-render) only when something changed.
 */
export function addFoundExits(character: string, keys: readonly string[], gone: readonly string[] = []): void {
  const who = owner(character);
  if (!who || (keys.length === 0 && gone.length === 0)) return;
  const now = getFoundExits(who);
  const goneNow = gone.filter((k) => !keys.includes(k));
  if (keys.every((k) => now.has(k) && !now.has(GONE + k)) && goneNow.every((k) => now.has(GONE + k))) return;
  const next = new Set([...now, ...keys, ...goneNow.map((k) => GONE + k)]);
  for (const k of keys) next.delete(GONE + k);
  cache.set(who, next);
  try {
    localStorage.setItem(KEY + who, JSON.stringify([...next]));
  } catch {
    // Storage blocked: found exits last this page load only.
  }
  shareSave(KEY + who, [...next], ORIGIN);
  listeners.forEach((l) => l());
}

export function useFoundExits(character: string): ReadonlySet<string> {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => getFoundExits(character),
  );
}
