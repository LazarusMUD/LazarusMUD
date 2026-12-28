import type { Destination } from "@lazarus/automation/nav/destinations";
import type { SpawnTable } from "@lazarus/automation/nav/catalog";

/**
 * A room the player saved with Save This Place (SYS-platform-beta/client-my-paths-section): the account's, in the travel store beside
 * its loops (`travelStore.ts` `Stored.places`), since every character walks the same world.
 */
export interface SavedPlace {
  /** `place:` and the time it was saved, in base 36. */
  id: string;
  name: string;
  /** The map's room key. */
  room: string;
}

// cap: budget 100 places x ~80 B is 8 KB of the 2 MiB account settings blob (protocol/src/clientSettings.ts); owner may raise
export const PLACES_MAX = 100;

const PLACE = "place:";
export const isPlaceId = (id: string): boolean => id.startsWith(PLACE);

/** Stored places that still have their shape, each id and each room once. */
export function parsePlaces(raw: unknown): SavedPlace[] {
  if (!Array.isArray(raw)) return [];
  const out: SavedPlace[] = [];
  for (const p of raw as Partial<SavedPlace>[]) {
    if (typeof p?.id !== "string" || !isPlaceId(p.id) || typeof p.name !== "string" || !p.name.trim() || typeof p.room !== "string" || !p.room) continue;
    if (!out.some((o) => o.id === p.id || o.room === p.room)) out.push({ id: p.id, name: p.name, room: p.room });
  }
  return out.slice(0, PLACES_MAX);
}

/** Why a room can't be saved: a room is saved once, and a full list drops nothing. Null when it can. */
export function placeRefusal(places: readonly SavedPlace[], room: string): string | null {
  const had = places.find((p) => p.room === room);
  if (had) return `Already in My Places as ${had.name}`;
  return places.length >= PLACES_MAX ? `Limit of ${PLACES_MAX} saved places: delete one in My Places.` : null;
}

/** The places with this room first; or why it can't be saved (`placeRefusal`). */
export function placesWith(places: readonly SavedPlace[], room: string, name: string, now: number): SavedPlace[] | string {
  const no = placeRefusal(places, room);
  if (no) return no;
  let at = now;
  while (places.some((p) => p.id === PLACE + at.toString(36))) at++;
  return [{ id: PLACE + at.toString(36), name: name.trim() || room, room }, ...places];
}

/** A saved place as Travel walks to it and pins it. */
export const placeDestination = (p: SavedPlace, area = ""): Destination => ({ id: p.id, name: p.name, area, kind: "other", rooms: [p.room] });

/** The area a room is listed under in the game data; "" when it names none. */
export function areaOfRoom(table: SpawnTable | undefined, room: string): string {
  const a = table?.sets[table.rooms[room] ?? table.listed?.[room] ?? -1]?.a ?? -1;
  return a >= 0 ? table!.areas[a] ?? "" : "";
}
