import { storeJsonFiles } from "@lazarus/engine/internal/content/worldSource";
import { buildNavData, type NavDataSource } from "@lazarus/automation/nav/navData";

/**
 * The map and the travel catalogue built from the server's published world (`content.db`, SYS-platform-beta/
 * editor-json-readers-from-store): the same records the JSON folder gives (engine content/worldSource.ts
 * `storeJsonFiles`), so the vanilla world lays out byte for byte as `navDataFromDir` does. Node only, and kept out of
 * `navDataFs.ts` so the Vite dev server and the offline runner never load the SQLite driver. Only the game-data worker
 * (`navDataWorker.ts`) uses it; its bundle leaves `better-sqlite3` external (engine scripts/build-headless.mjs).
 */
export function navDataFromStore(contentDb: string, log?: (line: string) => void, progress?: NavDataSource["progress"]): ReturnType<typeof buildNavData> {
  const files = storeJsonFiles(contentDb);
  try {
    return buildNavData({ json: files.json, log, ...(progress ? { progress } : {}) });
  } finally {
    files.close();
  }
}
