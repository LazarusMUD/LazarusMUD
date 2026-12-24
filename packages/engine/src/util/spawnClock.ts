/**
 * SYS-platform-beta/test-speed-respawn-wait: a room's refill wait and a unique monster's cooldown count minutes of the wall clock
 * (`_GENERATE_MONSTER` reads `now()`), not ticks. A test engine at `TEST_GAME_SPEED=N` ticks N times a second, so without this its
 * rooms refilled N times too slowly and every sped-up count played in starved rooms. At speed 1, every real host
 * (`testGameSpeed` refuses any other in production), it returns the time it was given.
 */
let speed = 1;
let since = 0;

/** Set once at boot, before the world is made. */
export function setSpawnSpeed(n: number, nowMs: number): void {
  speed = n;
  since = nowMs;
}

/** The time the monster rules count in, for the wall time `ms`. */
export function spawnTime(ms: number): number {
  return speed === 1 ? ms : since + (ms - since) * speed;
}
