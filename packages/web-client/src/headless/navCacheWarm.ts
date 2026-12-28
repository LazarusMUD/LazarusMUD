import { fileURLToPath } from "node:url";
import { navDataJsonCached, navDataJsonFresh, type NavDataJson } from "./navDataCache.js";

// SYS-platform-beta/everyday-scenario-timeout-under-load: the in-process scenario runs (scenario/inProcess.ts) read the nav
// data through this cache. On a miss (new checkout, or any change to the nav-building code, which is in the key) every test
// worker rebuilt it on its own, all at once, inside its first test's timeout. navCacheWarm.globalSetup.ts builds it once in
// vitest's main process before any worker starts.

/** The engine's game data (BYO) and the git-ignored cache the scenario runs and the dev server share. */
export const GAME_DATA_DIR = fileURLToPath(new URL("../../../engine/data", import.meta.url));
export const NAV_CACHE_DIR = fileURLToPath(new URL("../../node_modules/.cache/nav-data", import.meta.url));

/** Fill the cache if it misses. "no-data" when the game data is absent (the scenario files then skip). */
export function warmNavCache(
  dataDir = GAME_DATA_DIR,
  cacheDir = NAV_CACHE_DIR,
  build: (dataDir: string, log?: (line: string) => void) => NavDataJson | null = navDataJsonFresh,
): "hit" | "built" | "no-data" {
  let built = false;
  const got = navDataJsonCached(dataDir, cacheDir, undefined, (d, log) => { built = true; return build(d, log); });
  return got === null ? "no-data" : built ? "built" : "hit";
}
