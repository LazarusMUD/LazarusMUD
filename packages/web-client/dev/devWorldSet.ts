/**
 * `vite dev` only (vite.config.ts navData), kept out of src/ so engine code never reaches the bundle (automation
 * engineImportsShared.test.ts): the client text set the dev engine will send its players, installed in this
 * process before the page's map build, as the server, the updater's prebuild and an editor sandbox do for theirs
 * (engine originals/worldClientSet.ts). The loop lines word an alignment door with the set's reputation words, and the set
 * is part of the nav-cache key (navDataCache.ts navOriginalsKey), so without it the dev page said Outer Keep's way in needed
 * a stat (SYS-platform-beta/nav-data-vite-dev-originals). Reads only: nothing is written to the world's store.
 */
import fs from "node:fs";
import path from "node:path";
import { setOriginals } from "@lazarus/automation/model/originals";
import { storedWorldClientSet } from "@lazarus/engine/originals/worldClientSet";

/**
 * The dev engine's world store: CONTENT_DB_PATH, else content.db beside DB_PATH, else beside the engine's own players.db
 * (engine index.ts + content/serverLoad.ts contentDbPath, mirrored for a dev checkout).
 */
export function devContentDb(engineDir: string, env: NodeJS.ProcessEnv = process.env): string {
  if (env.CONTENT_DB_PATH) return path.resolve(env.CONTENT_DB_PATH);
  const players = env.DB_PATH ? path.resolve(env.DB_PATH) : path.join(engineDir, "data", "players.db");
  return path.join(path.dirname(players), "content.db");
}

/**
 * Installs the set the next boot of the dev engine would send for `dataDir` (its game-data folder) and `liveDb` (its store),
 * read as the updater's prebuild reads it. Returns false, installing nothing, when the world has no words (no BYO data).
 */
export function installDevWorldSet(dataDir: string, liveDb: string): boolean {
  const set = storedWorldClientSet({ contentDb: fs.existsSync(liveDb) ? liveDb : null, boot: { liveDb, importDir: dataDir } });
  if (!set) return false;
  setOriginals(set.hash, set.text, set.commandWords);
  return true;
}
