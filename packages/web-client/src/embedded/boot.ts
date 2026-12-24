/**
 * SYS-platform-beta/web-client-embedded-play: imported first by main.tsx, before any module that reads storage at load. On the
 * editor sandbox's play page it puts in-memory storage on the window and signs the tab in with the page's ticket; on any other
 * page it does nothing.
 */
import { gameDataAt, noGameData } from "@lazarus/automation/model/gameData";
import { EMBEDDED, installMemoryStorage, seedTicket } from "./embedded.js";

if (EMBEDDED) {
  installMemoryStorage(window);
  // editor-sandbox-play-map-fetch: the draft's map files from the play meta's folder; none while the sandbox is stopped.
  if (EMBEDDED.data) gameDataAt(EMBEDDED.data);
  else noGameData();
  seedTicket(EMBEDDED, window.sessionStorage, Date.now());
}
