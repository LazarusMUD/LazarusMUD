import fs from "node:fs";
import path from "node:path";
import { buildNavData, type NavDataSource } from "../nav/navData.js";

/**
 * The map and the travel catalogue built from an operator's data folder (`GAME_DATA_DIR`): its engine JSON files. Node only. The engine's game-data worker (`navDataWorker.ts`, served at `/data/*.json`), the
 * offline runner (`worker.ts`) and the Vite dev server all read the folder through this, so they lay out the same map.
 */
export function navDataFromDir(dataDir: string, log?: (line: string) => void, progress?: NavDataSource["progress"]): ReturnType<typeof buildNavData> {
  return buildNavData({
    json: (name) => {
      const file = path.join(dataDir, name);
      return fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, "utf8")) : null;
    },
    log,
    ...(progress ? { progress } : {}),
  });
}
