/**
 * `SYS-platform-beta/nav-drop-small-starved-loops` (owner s874): a starved loop of a handful of rooms is no loop for a player, so
 * the catalogue leaves it out. A larger starved loop stays, with its "few monsters" tag.
 */
import { SMALL_LAP_ROOMS } from "./generate.js";
import type { LoopEntry } from "./loops.js";

// cap: internal the levels looked at; a loop with no top level serves every one above it, so the last stands for all higher
const TOP_LEVEL = 100;

const small = (l: LoopEntry): boolean => !!l.why?.starved && (l.why.request.within?.length ?? 0) <= SMALL_LAP_ROOMS;

/** Open to every class, alignment and kit: no door on the way in, and no moving room that only some characters stay put in. */
const openToAll = (l: LoopEntry): boolean => !l.why?.family?.door && !l.why?.family?.stay && !l.why?.family?.wayStay;

/** The character levels a loop serves: its card's, from the level its way in opens at. */
function levelsOf(l: LoopEntry): number[] {
  const from = Math.max(1, l.level?.min ?? 1, l.why?.family?.opens ?? 1), to = Math.min(TOP_LEVEL, l.level?.max ?? TOP_LEVEL);
  return Array.from({ length: Math.max(0, to - from + 1) }, (_, i) => from + i);
}

/**
 * `loops` without the small starved ones, never taking the last loop a character level has: one goes only when each of its
 * levels has a loop that is not small and starved itself and is `openToAll`, so no class or alignment loses its last one
 * either. In a small world where every loop is thin they all stay. The rest keep their order and ids: a pin of one that went
 * falls off and never opens another.
 */
export function dropSmallStarved(loops: readonly LoopEntry[]): LoopEntry[] {
  const served = new Set(loops.filter((l) => !small(l) && openToAll(l)).flatMap(levelsOf));
  return loops.filter((l) => !small(l) || levelsOf(l).some((lv) => !served.has(lv)));
}
