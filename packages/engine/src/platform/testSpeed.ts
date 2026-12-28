/**
 * SYS-platform-beta/test-rig-speed (owner s363): a test engine may run the game faster than real time, so a live client pass
 * (party trips, training, laps) takes minutes instead of hours. `TEST_GAME_SPEED=N` makes the loop tick N times a second;
 * every game timer is counted in ticks, so the whole game keeps its shape, just sooner. The engine announces N in
 * `serverOptions` (`gameSpeed`) and the client's game clock (web-client `gameClock.ts`) scales its automation timers by it.
 *
 * Never on a real host: gameplay pacing is one tick a second (CLAUDE.md, ADR-0015), so a production engine refuses to start
 * with the setting rather than run a sped-up game for players.
 */
// cap: internal test-only speed multiplier
export const MAX_TEST_GAME_SPEED = 20;

/**
 * SYS-platform-beta/soak-compressed-clock: the period of a host job that runs on wall time (metrics downsample, backups),
 * shortened on a test engine so a leak soak at N runs it as often per game hour as a real host does. Exactly `ms` at speed 1,
 * which is every real host (testGameSpeed refuses any other speed in production). Gameplay timers never use it: they count
 * ticks, which TEST_GAME_SPEED already speeds up.
 */
export function testScaledMs(ms: number, speed: number): number {
  return speed === 1 ? ms : Math.max(1, Math.round(ms / speed));
}

/** The speed the env asks for (1 when unset); throws on a production host or a value outside 1..MAX_TEST_GAME_SPEED. */
export function testGameSpeed(env: Record<string, string | undefined>): number {
  const raw = env.TEST_GAME_SPEED?.trim();
  if (!raw) return 1;
  if (env.NODE_ENV === "production") {
    throw new Error("TEST_GAME_SPEED is for test engines only; a production host (NODE_ENV=production) runs the game at one tick a second. Remove it.");
  }
  const n = Number(raw);
  if (!Number.isFinite(n) || n < 1 || n > MAX_TEST_GAME_SPEED) {
    throw new Error(`TEST_GAME_SPEED must be a number from 1 to ${MAX_TEST_GAME_SPEED} (got "${raw}").`);
  }
  return n;
}
