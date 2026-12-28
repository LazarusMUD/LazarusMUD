import type { Generated } from "@lazarus/automation/nav/generate";
import type { LoopEntry } from "@lazarus/automation/nav/loops";

/**
 * Spreading runners over laps (SYS-platform-beta/bots-loop-spread, ADR-0031 decision 6). The planner caches one answer per
 * band and region, so every bot of a level that starts in one town got the same three laps and played the first: the s493
 * live pass had all ten in the Dark Tunnel for an hour. A planned run now takes the lap the fewest other runners in this
 * worker are hunting, best first on a tie, as players spread out when they find a spot taken.
 */

/** The rooms a lap hunts: a generated or listed lap's rooms that fit; any other loop's rooms on its steps. */
export function huntRoomsOf(lap: Pick<LoopEntry, "steps" | "why"> | Pick<Generated, "steps" | "why">): Set<string> {
  // A listed loop keeps its fitting rooms in `request.within` only (nav.json leaves `rooms` out: nav/families.ts).
  const fits = lap.why?.rooms?.filter((r) => r.fits).map((r) => r.key) ?? lap.why?.request?.within ?? [];
  return new Set(fits.length ? fits : lap.steps.map((s) => s.to));
}

/**
 * The lap to play: the one whose hunting rooms the fewest other runners share (`crowd`), the planner's order on a tie.
 * `crowd` absent: the planner's best. Null for no laps.
 */
export function leastCrowded<T extends Pick<Generated, "steps" | "why">>(laps: readonly T[], crowd?: (rooms: ReadonlySet<string>) => number): T | null {
  if (!crowd) return laps[0] ?? null;
  let best: T | null = null;
  let fewest = Infinity;
  for (const lap of laps) {
    const n = crowd(huntRoomsOf(lap));
    if (n < fewest) [best, fewest] = [lap, n];
  }
  return best;
}

/**
 * Where people fought monsters lately, from the server (engine platform/bots/hunters.ts): for each person, the rooms with the
 * minutes they fought there. `need`: in how many different minutes makes it hunting, not passing through.
 */
export interface PeopleHunting { need: number; people: [room: string, minutes: number[]][][] }

/** Whether a person hunts in `rooms` (SYS-platform-beta/bots-yield-to-players). */
export function personHunts(rooms: ReadonlySet<string>, { need, people }: PeopleHunting): boolean {
  return people.some((fights) => new Set(fights.filter(([room]) => rooms.has(room)).flatMap(([, minutes]) => minutes)).size >= need);
}

/** How many of `others` hunt any of `rooms`. */
export function sharing(rooms: ReadonlySet<string>, others: Iterable<ReadonlySet<string> | null>): number {
  let n = 0;
  for (const o of others) {
    if (!o) continue;
    for (const r of rooms) {
      if (o.has(r)) {
        n++;
        break;
      }
    }
  }
  return n;
}
