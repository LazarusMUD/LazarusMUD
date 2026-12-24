import { useSyncExternalStore } from "react";
import { gameDataVersion, onGameDataChange } from "@lazarus/automation/model/gameData";

/** The React half of the game-data fetch (SYS-platform-beta/pkg-automation): the fetch and tags live in `@lazarus/automation/model/gameData`. */
export * from "@lazarus/automation/model/gameData";

/** `gameDataVersion` for a component: put it in the deps of the effect that loads the data. */
export function useGameDataVersion(): number {
  return useSyncExternalStore(onGameDataChange, gameDataVersion, gameDataVersion);
}
