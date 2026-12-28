import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { defineConfig, type Plugin } from "vite";
import react from "@vitejs/plugin-react";
import { NAV_CACHE_DIR, navDataJsonCached } from "./src/headless/navDataCache.js";
import { devContentDb, installDevWorldSet } from "./dev/devWorldSet.js";
import { devEngineHttp } from "./src/wsUrl.js";

const here = path.dirname(fileURLToPath(import.meta.url));
// The game data `vite dev` serves the map and travel files from: GAME_DATA_DIR (the engine's own name for it), else the dev
// copy in packages/engine/data. BYO data, never committed. A built page holds none: the game server builds and serves
// these files from the sysop's data folder (SYS-platform-beta/client-runtime-data, engine platform/clientGameData.ts).
const ENGINE_DATA = path.resolve(here, process.env.GAME_DATA_DIR || "../engine/data");
const LAYOUT_PATH = "/data/rooms-layout.json";
const NAV_PATH = "/data/nav.json";

/**
 * `vite dev` only: answers /data/rooms-layout.json and /data/nav.json as the game server does in production. `vite build`
 * emits no game data and no copy of it: node-side readers build the catalogue themselves through the same cache
 * (navDataCache.ts `navCatalogueText`; SYS-platform-beta/nav-cache-build-fails-loud: a build's copy went stale).
 */
function navData(): Plugin {
  let cached: { layout: string; nav: string } | null | undefined;
  const generate = (warn: boolean) => {
    if (cached !== undefined) return cached;
    // Cached by a hash of the layout code and the data files (src/headless/navDataCache.ts): a cold start lays out the whole
    // map (~10-60 s), a warm one reads the saved text (SYS-platform-beta/client-dev-start-slow).
    // nav-data-vite-dev-originals: the client text set the dev engine sends goes in first (alignment doors, the cache key).
    installDevWorldSet(ENGINE_DATA, devContentDb(path.resolve(here, "../engine")));
    const data = navDataJsonCached(ENGINE_DATA, NAV_CACHE_DIR, (line) => console.log(line));
    if (!data) {
      if (warn) console.warn(`[nav-data] ${ENGINE_DATA}/rooms.json not found; the minimap and travel overlay will be empty.`);
      return (cached = null);
    }
    return (cached = data);
  };
  const serve = (json: () => string | undefined) => (_req: unknown, res: import("node:http").ServerResponse, next: () => void) => {
    const body = json();
    if (body === undefined) return next();
    res.setHeader("Content-Type", "application/json");
    res.end(body);
  };
  return {
    name: "nav-data",
    configureServer(server) {
      // The catalogue takes seconds (map layout + loops): build it before the server listens, not on the
      // first request, which would stall every module request behind it.
      generate(true);
      server.middlewares.use(LAYOUT_PATH, serve(() => generate(true)?.layout));
      server.middlewares.use(NAV_PATH, serve(() => generate(true)?.nav));
    },
  };
}

/**
 * Emits `version.json` (`{ "build": VITE_BUILD_ID }`) next to index.html; the client compares it
 * with its own build to offer a reload after a deploy (`src/update/version.ts`). No build id, no file.
 */
function versionFile(): Plugin {
  return {
    name: "version-file",
    generateBundle() {
      const build = process.env.VITE_BUILD_ID;
      if (build) this.emitFile({ type: "asset", fileName: "version.json", source: JSON.stringify({ build }) });
    },
  };
}

export default defineConfig({
  plugins: [react(), navData(), versionFile()],
  server: {
    port: 3500,
    // SYS-platform-beta/account-stay-signed-in: the kept sign-in route must be same-origin with the page (its cookie is
    // SameSite=Strict and path-limited), as Caddy makes it in production.
    // It goes to the engine the page's WebSocket goes to (VITE_WS_URL on a stream's port block), not always 3400: a dev page on
    // another engine logged a 502 on every sign-in (SYS-platform-beta/client-console-errors-uncounted).
    proxy: { "/auth/device": { target: devEngineHttp(process.env.VITE_WS_URL) } },
  },
});
