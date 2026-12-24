import { createContext, useContext } from "react";
import type { Travel } from "./useTravel.js";

/**
 * The page's travel runner, for modules that start a walk without taking it through their props (the map's
 * tap-to-travel, `SYS-platform-beta/client-map-expand`). Null where no runner exists (the fixture page).
 */
export const TravelContext = createContext<Travel | null>(null);

export const useTravelContext = () => useContext(TravelContext);
