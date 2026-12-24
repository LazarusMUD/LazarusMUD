/**
 * The game clock the automation reads (SYS-platform-beta/test-rig-speed, owner s363). On a real host it IS the wall clock:
 * the game ticks once a second (ADR-0015). A test engine started with `TEST_GAME_SPEED=N` ticks N times a second and says
 * so in `serverOptions` (`gameSpeed`); this clock then runs N times faster, so every wait, timeout and re-ask the
 * automation measures in milliseconds (`REASK_MS`, `WAIT_MS`, `ANSWER_TIMEOUT_MS`, `AVOID_MS`, the party wait minutes,
 * the rate windows) shrinks by the same factor without each constant knowing about it.
 *
 * One clock per JS realm (a browser tab, or the offline runner's worker). A speed change re-anchors, so the clock never
 * jumps. Test rigs only: a stamp saved to storage while fast (a danger mark, a death marker) reads as further in the
 * future once the speed goes back to 1, which a throwaway rig profile can live with.
 */
let speed = 1;
let realAt = Date.now();
let gameAt = realAt;
/** A test's virtual clock (`setClockSource`); null on every real host. */
let virtualNow: (() => number) | null = null;

/** Milliseconds on the game clock: `Date.now()` at speed 1 (a test's virtual clock when one is set). */
export function gameNow(): number {
  if (virtualNow) return virtualNow();
  return gameAt + (Date.now() - realAt) * speed;
}

/**
 * Test-only seam (SYS-platform-beta/runner-scenario-headless-tier): the in-process runner scenarios read the game clock off
 * their virtual clock, so a run is the same at any machine speed. Nothing in the tab or the worker calls it; null puts the
 * wall clock back.
 */
export function setClockSource(fn: (() => number) | null): void {
  virtualNow = fn;
}

export function gameSpeed(): number {
  return speed;
}

/** A speed below 1 or not a finite number is 1 (a malformed `serverOptions` never slows the game). */
export function setGameSpeed(next: number): void {
  const n = Number.isFinite(next) && next >= 1 ? next : 1;
  if (n === speed) return;
  gameAt = gameNow();
  realAt = Date.now();
  speed = n;
}

/** A polling interval (the 500 ms runner loops) scaled to the game speed, never below 25 ms. */
export function pollMs(ms: number): number {
  return Math.max(25, Math.round(ms / speed));
}
