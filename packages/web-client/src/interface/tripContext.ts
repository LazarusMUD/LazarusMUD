import { createContext, useContext } from "react";
import type { TravelSlot } from "./bars.js";
import type { TripChoice, TripPick } from "./travelSlot.js";

/**
 * SYS-platform-beta/v15-bar-travel-slots: what a Travel slot reaches, from CharacterView (which owns Travel and its overlay).
 * `press` runs the slot (`travelSlot.ts` tripAction: start now, or open Travel on the entry); `choices` are what the fill form
 * offers (the character's pins, then saved loops). `confirm` opens Travel on an entry's confirmation: the large map's Go and
 * Travel Here, when the way there needs the player's choice (map-start-skips-warnings). Null where there is no Travel (the fixture page without one).
 */
export interface TripReach {
  press(slot: TravelSlot): void;
  confirm(pick: TripPick): void;
  choices: readonly TripChoice[];
}
export const TripContext = createContext<TripReach | null>(null);
export const useTrip = () => useContext(TripContext);
