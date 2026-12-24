import { DEFAULT_TRAVEL_SETTINGS } from "@lazarus/automation/nav/travel";
import type { Travel } from "../nav/useTravel.js";

/**
 * A fixture's stand-in Travel (SYS-platform-beta/fixture-vmap-party-crash). A real Travel always carries `settings` (useTravel
 * loads the defaults before any stored ones), so modules read it without a guard (Party's buffs glance, social.tsx). Every
 * stand-in starts from the defaults and lays its own fields over them, so no fixture page draws a Travel a player never has.
 */
export const fixtureTravelOf = (fields: object): Travel => ({ settings: { ...DEFAULT_TRAVEL_SETTINGS }, checkPack: () => {}, ...fields }) as unknown as Travel;
