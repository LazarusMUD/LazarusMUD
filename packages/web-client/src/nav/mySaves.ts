import { moveDestination, type SavedPath } from "@lazarus/automation/automation/paths";
import type { RoomGraph } from "@lazarus/automation/model/stream/room-graph";
import type { Destination } from "@lazarus/automation/nav/destinations";
import type { LoopEntry } from "@lazarus/automation/nav/loops";
import { matchesDestination, matchesLoop, splitPinned } from "@lazarus/automation/nav/overlay";
import type { RecentPick } from "@lazarus/automation/nav/overlay";
import { placeDestination, type SavedPlace } from "./savedPlaces.js";

/**
 * What the player made, in Travel's My Places and My Loops (SYS-platform-beta/client-my-paths-section, owner 2026-12-22), one row
 * each. The sort is made on reading, so an old save needs no step: a recording that ends where it began is a loop, any other is
 * a place. A recorded path and the loop Add Bank and Training Trips made of it are one row. Paths are kept per character, loops and places per
 * account, so a recorded loop can be here without its path (another character recorded it).
 */
export interface OwnRow {
  /** The place's or loop's id; a path not in Loops has the id its loop would get, so its row stays the same row once it has that loop. */
  id: string;
  name: string;
  path?: SavedPath;
  loop?: LoopEntry;
  place?: SavedPlace;
}

/** A loop the player made or recorded, not one of the game data's. */
export const isOwnLoop = (l: Pick<LoopEntry, "source">): boolean => l.source === "generated" || l.source === "recorded";

/** The row id of a recorded path, which is also its loop's id (`recordedLoopEntry`). */
export const pathRowId = (pathId: string): string => `rec:${pathId}`;

// The ids start with the time in base 36 (`newId`, `saveLoop`, `newPlace`): 8 digits from 1972 to 2059. An older id without one sorts last.
const madeAt = (id: string): number => {
  const m = /^(?:gen|rec|place):([0-9a-z]{8})/.exec(id);
  const t = m ? parseInt(m[1], 36) : 0;
  return t > Date.UTC(2020, 0) && t < Date.UTC(2059, 0) ? t : 0;
};

export type OwnTab = "places" | "loops";

/** The tab a row is on. Every row has exactly one. */
export const ownTabOf = (row: Pick<OwnRow, "loop" | "path">): OwnTab => (row.loop || row.path?.loop ? "loops" : "places");

/** The row's key among Travel's rows (`data-row`), as its list keys any place or loop. */
export const ownRowKey = (row: Pick<OwnRow, "id" | "loop" | "path">): string => `${ownTabOf(row) === "loops" ? "loop" : "destination"}:${row.id}`;

/** The own rows of both tabs: pinned ones first in pin order, then the newest first. */
export function ownRows(paths: readonly SavedPath[], loops: readonly LoopEntry[], places: readonly SavedPlace[], pins: readonly RecentPick[]): Record<OwnTab, OwnRow[]> {
  const byId = new Map<string, OwnRow>();
  for (const l of loops) if (isOwnLoop(l)) byId.set(l.id, { id: l.id, name: l.name, loop: l });
  for (const p of paths) {
    const id = pathRowId(p.id);
    const row = byId.get(id);
    if (row) row.path = p;
    else byId.set(id, { id, name: p.name, path: p });
  }
  for (const p of places) byId.set(p.id, { id: p.id, name: p.name, place: p });
  const all = [...byId.values()].sort((a, b) => madeAt(b.id) - madeAt(a.id));
  const of = (tab: OwnTab, kind: RecentPick["kind"]) => {
    const mine = all.filter((r) => ownTabOf(r) === tab);
    const { pinned, rest } = splitPinned(pins, kind, mine, mine);
    return [...pinned, ...rest];
  };
  return { places: of("places", "destination"), loops: of("loops", "loop") };
}

/** Whether a search finds the row: as any loop or place, or by the path's name. */
export function matchesOwn(row: OwnRow, query: string, areaOf: (room: string) => string = () => ""): boolean {
  if (row.place) return matchesDestination(placeDestination(row.place, areaOf(row.place.room)), query);
  if (row.loop && matchesLoop(row.loop, query)) return true;
  return !!row.path && matchesLoop({ id: row.id, name: row.path.name, file: "", area: "", level: null, monsters: [], steps: [], source: "recorded" }, query);
}

/** The room a recording ends in; an older one names it only by its last step, which needs the map. Null when neither does. */
export function pathEnd(path: SavedPath, graph: RoomGraph | undefined): string | null {
  if (path.end) return path.end;
  const last = path.steps.at(-1);
  if (!last || !graph) return null;
  return /^(open|op)\s/i.test(last.command) ? last.from : moveDestination(graph, last.from, last.command);
}

/** The room a recording starts in, as a trip: `map:` ids are in no list, so Recent Trips never keeps it. */
export function pathStart(path: SavedPath, nameOf: (room: string) => string | undefined): Destination | null {
  const room = path.start ?? path.steps[0]?.from;
  return room ? { id: `map:${room}`, name: nameOf(room) ?? room, area: "", kind: "other", rooms: [room] } : null;
}

interface Stores {
  travel: { renameLoop: (id: string, name: string) => void; deleteLoop: (id: string) => void; renamePlace: (id: string, name: string) => void; deletePlace: (id: string) => void };
  automation: { paths: SavedPath[]; setPaths: (paths: SavedPath[]) => void };
}

/** Renames every part of a row; a blank name is ignored. */
export function renameOwn({ travel, automation }: Stores, row: OwnRow, name: string): void {
  const to = name.trim();
  if (!to) return;
  if (row.place) travel.renamePlace(row.place.id, to);
  if (row.loop) travel.renameLoop(row.loop.id, to);
  const id = row.path?.id;
  if (id) automation.setPaths(automation.paths.map((p) => (p.id === id ? { ...p, name: to } : p)));
}

/** Deletes every part of a row. Only `DeleteOwnAsk`'s answer calls it: nothing the player made goes without that question. */
export function deleteOwn({ travel, automation }: Stores, row: OwnRow): void {
  if (row.place) travel.deletePlace(row.place.id);
  if (row.loop) travel.deleteLoop(row.loop.id);
  const id = row.path?.id;
  if (id) automation.setPaths(automation.paths.filter((p) => p.id !== id));
}

