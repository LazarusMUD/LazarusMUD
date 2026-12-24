import type { Subsystem } from "../loop.js";
import type { WorldState } from "../world/state.js";
import { NTERMS } from "../world/state.js";
import { type Rng, defaultRng, genrnd } from "./resolve.js";

/**
 * `_SHUFFLE_MAPPINGS`: the online mapping `DS:0xe0e` is reset to the identity, then `_NTERMS` times two
 * `GENRDN(0, _NTERMS)` pick two entries to swap. Called at boot and first thing in `_BACKGROUND_SLOW`
 * before the slow character and monster updates. The monster pass visits and scans
 * users in this order, so it decides which of several players a monster turns on (SYS-monster-ai/target-reselect;
 * live 2026-10-15, reselect-trace.csv: the 14 shuffles reproduce every scan of the capture).
 */
export function shuffleMappings(world: WorldState, rng: Rng = defaultRng): void {
  const m = world.onlineOrder;
  for (let i = 0; i < m.length; i++) m[i] = i;
  for (let i = 0; i < NTERMS; i++) {
    const a = genrnd(rng, 0, NTERMS);
    const b = genrnd(rng, 0, NTERMS);
    [m[a], m[b]] = [m[b], m[a]];
  }
  world.onlineOrderChanged();
}

/** The SLOW-tier shuffle; register it ahead of the other 30 s subsystems (it runs first in `_BACKGROUND_SLOW`). */
export function createShuffleMappingsSubsystem(world: WorldState, rng: Rng = defaultRng): Subsystem {
  return { name: "shuffleMappings", cadence: 30, update: () => shuffleMappings(world, rng) };
}
