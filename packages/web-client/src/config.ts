import { resolveWsUrl } from "./wsUrl.js";
import { EMBEDDED } from "./embedded/embedded.js";

/** The game WebSocket for this page (see `resolveWsUrl`); the sandbox play page's own socket from its meta (web-client-embedded-play). */
export const WS_URL = EMBEDDED?.ws ?? resolveWsUrl(import.meta.env, location);

/** Stamped into bug reports so a report names the build the tester ran (defined in update/version.ts, which has no import-time `location`). */
export { BUILD_ID } from "./update/version.js";
