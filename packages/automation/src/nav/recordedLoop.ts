import { brokenStep, type SavedPath } from "../automation/paths.js";
import type { RoomGraph } from "../model/stream/room-graph.js";
import type { SpawnTable } from "./catalog.js";
import { toRouteSteps, type LoopEntry } from "./loops.js";

/**
 * A recorded (or once imported) loop path as a loop entry (`SYS-platform-beta/nav-path-banking`): the Travel runner then
 * walks it with everything catalogue loops have (the bank mark's deposit trip, the toll top-up, train on level, the item
 * list, the yield row). The path runner (`automation/runner.ts`) keeps none of that. The entry is the player's, saved in the
 * travel store beside generated loops (`useTravel` `addPathLoop`), with id `rec:<path id>` so adding it again replaces it.
 *
 * Its monsters and area come from the spawn table for the lap's rooms when the game data has one; it has no level (the No Level group):
 * nothing was stated for it, and the player who recorded it chose it.
 */
export function recordedLoopEntry(path: SavedPath, graph: RoomGraph, table?: SpawnTable): LoopEntry | string {
  if (!path.loop) return "Only a loop (one that ends where it starts) can go in Loops.";
  if (path.steps.length === 0) return "The path has no steps.";
  const broken = brokenStep(path);
  if (broken >= 0) return `Step ${broken + 1} changed rooms with no command. Record the path again.`;
  const unknown = path.steps.find((s) => !graph.rooms.has(s.from));
  if (unknown) return `The map has no room ${unknown.from}, so this path cannot be planned.`;
  const steps = toRouteSteps(path.steps);

  const tally = new Map<string, number>();
  const areas = new Map<string, number>();
  if (table) {
    for (const key of new Set(steps.map((s) => s.from))) {
      const set = table.sets[table.rooms[key] ?? -1];
      for (const name of new Set(set?.m.map((i) => table.monsters[i].name))) tally.set(name, (tally.get(name) ?? 0) + 1);
      // A room that makes nothing is still of its area.
      const a = (set ?? table.sets[table.listed?.[key] ?? -1])?.a ?? -1;
      if (a >= 0) areas.set(table.areas[a], (areas.get(table.areas[a]) ?? 0) + 1);
    }
  }
  const byCount = (m: Map<string, number>) => [...m].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([k]) => k);
  return {
    id: `rec:${path.id}`,
    name: path.name,
    file: "",
    area: byCount(areas)[0] ?? "",
    level: null,
    monsters: byCount(tally),
    steps,
    source: "recorded",
  };
}
