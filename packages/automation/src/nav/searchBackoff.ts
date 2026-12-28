import { RETRY_REPEATS } from "./route.js";

/**
 * A hidden exit the map knows (a type-6 exit search finds; `SYS-platform-beta/runner-hidden-exit-search-cap`, owner s650): past
 * its first RETRY_REPEATS searches (route.ts) the search goes on with no cap, a wait before each next try that doubles from
 * SEARCH_BACKOFF_MS up to SEARCH_BACKOFF_MAX_MS; from SEARCH_LONG searches on the note says it is still searching. The find chance
 * is max(3, Perception - 15) in 100 (engine search.ts, F-093), so a dull searcher can need many tries. The player stops it by hand.
 * The leader's runner (`nav/travel.ts` searchMore) and a party member's (`automation/partySearch.ts`, party-search-assist) share it.
 */
// cap: owner s650 runner-hidden-exit-search-cap (backoff, no cap)
export const SEARCH_BACKOFF_MS = 2000;
// cap: owner s650 15 s between hidden-exit searches (the search has no cap)
export const SEARCH_BACKOFF_MAX_MS = 15_000;
export const SEARCH_LONG = 30;

/** The wait after the `extra`-th search past the first tries (0 = the first of them): doubling from SEARCH_BACKOFF_MS to the ceiling. */
export const searchBackoffMs = (extra: number): number => Math.min(SEARCH_BACKOFF_MAX_MS, SEARCH_BACKOFF_MS * 2 ** extra);

/**
 * The wait before a searcher's next search when it has made `done` so far, as the leader's runner spaces them: none through the
 * first RETRY_REPEATS.search tries and the first one past them, then the doubling back-off.
 */
export function searchWaitMs(done: number): number {
  const extra = done - RETRY_REPEATS.search - 1;
  return extra < 0 ? 0 : searchBackoffMs(extra);
}
