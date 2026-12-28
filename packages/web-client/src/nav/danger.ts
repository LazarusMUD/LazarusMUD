/**
 * Learned danger (SYS-platform-beta/nav-route-danger-review, owner 2026-11-04): the rooms this character died in, and the
 * rooms where it saw a monster its rules say to avoid, kept per character in browser storage. Routes go round them when
 * there is another way and say so when there isn't (`nav/travel.ts`). Only what the player met: nothing comes from the
 * game data (ADR-0021: the client never reveals what the game didn't show).
 */
import { onForgotten } from "../storage/worldReset.js";
import { shareSave, subscribeSavesPrefix } from "../storage/storeSync.js";

export interface DangerRoom {
  /** `map:room`. */
  room: string;
  /** What the runner says when a route passes it: "where you died", "where you saw <a monster>". */
  why: string;
  at: number;
}

/** The store's key prefix (+ the character's name): kept on the server too (`storage/serverSettings.ts`, part `danger`). */
export const DANGER_KEY = "lazarusmud.danger.";
const KEY = DANGER_KEY;
/** The most rooms kept; the oldest go first. */
// cap: budget 40 danger rooms remembered (about 1 KB in localStorage), oldest go first; owner may raise
export const DANGER_MAX = 40;

const cache = new Map<string, DangerRoom[]>();
const ORIGIN = {};

const parseRooms = (parsed: unknown): DangerRoom[] =>
  Array.isArray(parsed) ? parsed.filter((d) => typeof d?.room === "string" && typeof d?.why === "string") : [];

// The server's copy (settings-sync-scope-rest): another device's learned danger replaces this page's.
subscribeSavesPrefix(KEY, ORIGIN, (character, value) => cache.set(character, parseRooms(value)));
// reset-world: after a world reset the characters' stores are gone, and this page's copies with them.
onForgotten(() => cache.clear());

export function getDanger(character: string): DangerRoom[] {
  if (!character) return [];
  if (!cache.has(character)) {
    let rooms: DangerRoom[] = [];
    try {
      const raw = localStorage.getItem(KEY + character);
      rooms = parseRooms(raw ? (JSON.parse(raw) as unknown) : []);
    } catch {
      // storage blocked or corrupt: no learned danger
    }
    cache.set(character, rooms);
  }
  return cache.get(character)!;
}

/** Notes a room (newest first, one entry per room: the latest reason wins). */
export function addDanger(character: string, room: string, why: string, at: number): void {
  if (!character || !room) return;
  const rooms = [{ room, why, at }, ...getDanger(character).filter((d) => d.room !== room)].slice(0, DANGER_MAX);
  cache.set(character, rooms);
  try {
    localStorage.setItem(KEY + character, JSON.stringify(rooms));
  } catch {
    // storage blocked: kept for this page only
  }
  shareSave(KEY + character, rooms, ORIGIN);
}

/** `room` -> why, for the runner. */
export function dangerMap(character: string): Map<string, string> {
  return new Map(getDanger(character).map((d) => [d.room, d.why]));
}
