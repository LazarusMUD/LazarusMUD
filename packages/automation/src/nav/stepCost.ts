/**
 * SYS-platform-beta/client-runner-pure-modules slice 2: what a route step costs, read off the room graph alone (the exit it
 * takes, its toll, the HP its move can take). Pure: no runner state, so the runner, planners and tests share one reading.
 */
import { exitLands, type RoomExit, type RoomGraph } from "../model/stream/room-graph.js";
import { type RouteStep, type Traveller } from "./route.js";
import { dropOf, jumpHurt } from "./routeJumps.js";

/** The exit a step takes: the first of its room's exits that lands where the step goes; undefined off the graph. */
export function stepExit(graph: RoomGraph, step: Pick<RouteStep, "from" | "to">): RoomExit | undefined {
  return graph.rooms.get(step.from)?.exits.find((e) => exitLands(e) === step.to);
}

/** The toll, in copper, on the exit a route step takes (`gates.ts` type 4: gold); 0 for none. */
export function stepToll(graph: RoomGraph, step: Pick<RouteStep, "from" | "to">): number {
  const exit = graph.rooms.get(step.from)?.exits.find((e) => e.destKey === step.to && e.gate?.k === "toll");
  return exit?.gate?.k === "toll" ? exit.gate.gold * 100 : 0;
}

/** The tolls, in copper, on every step of a route. */
export function stepsToll(graph: RoomGraph, steps: readonly Pick<RouteStep, "from" | "to">[]): number {
  return steps.reduce((sum, st) => sum + stepToll(graph, st), 0);
}

/**
 * The most HP a step's command move can take on the way (`nav/specialCommands.ts` a cast's `damage` need), 0 for none:
 * read off the graph, so a loop's or saved path's typed `go hole` counts as a planned route's does.
 */
export function stepDamage(graph: RoomGraph, step: RouteStep, who: Traveller): number {
  const drop = dropOf(graph, step, who);
  if (drop) return drop.hurt;
  const typed = step.command.trim().replace(/\s+/g, " ").toLowerCase();
  const move = graph.rooms.get(step.from)?.commands?.find((c) => c.gate?.k === "command" && c.gate.phrase === typed && exitLands(c) === step.to);
  // A jump's miss casts a fall where it lands (nav-sweep-unknown-ability-check): rest first, as for a cast that hurts.
  const fall = jumpHurt(graph, step, who);
  return move?.gate?.k === "command" ? fall + move.gate.needs.reduce((n, x) => (x.k === "damage" ? n + x.max : n), 0) : 0;
}
