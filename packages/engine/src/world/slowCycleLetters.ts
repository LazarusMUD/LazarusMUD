import type { Subsystem } from "../loop.js";
import type { GameData } from "../types/templates.js";
import type { RoomCoords } from "../types/common.js";
import type { WorldState } from "./state.js";
import { type Rng, defaultRng, genrnd } from "../combat/resolve.js";
import { performRandomEvent } from "./randomEvent.js";

/** Ten direction words (dirnames / dirnames2 / dirnames3), each with three letter slots. */
const NDIRS = 10;

/**
 * The tail of `background_slow`, after the restock: a fresh `genrdn('A','Z')` into the letter slot
 * of each of the three copies of the ten direction words (30 draws, words in order, the three copies per word), then
 * `perform_random_event(genrdn(0,100))`. SYS-movement/slow-cycle-letter-draws: the draws are strict stream positions.
 * The letters themselves are not sent: the web transport prints plain direction words (owner 2026-10-23,
 * SYS-movement/direction-scramble). With `event` the random monster text runs on the roll (world/randomEvent.ts,
 * SYS-monster-ai/random-event-text); without it only the roll is drawn.
 */
export function slowCycleLetterDraws(rng: Rng = defaultRng, event?: RandomEventHost): void {
  for (let i = 0; i < NDIRS; i++) {
    genrnd(rng, 65, 90); // dirnames[i][1]
    genrnd(rng, 65, 90); // dirnames2[i][2]
    genrnd(rng, 65, 90); // dirnames3[i][3]
  }
  const roll = genrnd(rng, 0, 100); // perform_random_event's roll
  if (event) performRandomEvent(event.world, event.gameData, roll, rng, event.tellRoom);
}

/** What `perform_random_event` reads and where its line goes. */
export interface RandomEventHost {
  world: WorldState;
  gameData: GameData;
  tellRoom: (coords: RoomCoords, text: string) => void;
}

/** Register after the slow character / monster updates and the restock (its place in `background_slow`). */
export function createSlowCycleLettersSubsystem(rng: Rng = defaultRng, event?: RandomEventHost): Subsystem {
  return { name: "slowCycleLetters", cadence: 30, update: () => slowCycleLetterDraws(rng, event) };
}
