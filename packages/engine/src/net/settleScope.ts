/**
 * SYS-platform-beta/perf-settle-scope (PERF-6 option A): the after-command panel sweep settles only the sessions whose room
 * view may have changed: those in a room whose occupants changed (`WorldState.takeTouchedRooms`), the actor's, and those
 * sent any frame since the last sweep (`Session.framed`). The tick-end sweep still settles everyone, so a missed one waits
 * at most one tick (host pacing, ADR-0015/0021; the panel never shows more than the terminal did either way).
 *
 * Shadow check: under vitest (and with `PANEL_SHADOW=1`) every skipped session is probed (`Session.occupantsStale`): a
 * skip that would have changed the view is recorded here and healed at once; `settleScopeShadow.setup.ts` fails the test.
 * In production one sweep in `SAMPLE_EVERY` is probed and a miss is counted (`panel_scope_miss` metric) and healed.
 */
export const SHADOW_ALWAYS = process.env.VITEST === "true" || process.env.PANEL_SHADOW === "1";
export const SAMPLE_EVERY = 500;

export interface ScopeMiss {
  player: string;
  room: string;
  line: string;
}
const misses: ScopeMiss[] = [];

export function recordScopeMiss(m: ScopeMiss): void {
  if (misses.length < 50) misses.push(m);
}

/** Tests: the misses since the last call (emptied). */
export function takeScopeMisses(): ScopeMiss[] {
  return misses.splice(0);
}
