/**
 * The parts of the travel runner (`nav/travel.ts`) by name. They call each other both ways, so each is given this one object, typed down
 * to the parts it uses (`Pick<Parts, ...>` in its constructor). The runner fills it once, when the run begins.
 */

import type { StepKind } from "../../automation/stepOrder.js";
import type { TravelView } from "./types.js";
import type { Lines } from "./lines.js";
import type { Ways } from "./ways.js";
import type { Planner } from "./planner.js";
import type { Flight } from "./flight.js";
import type { Purse } from "./purse.js";
import type { PartyFunds } from "./partyFunds.js";
import type { Shops } from "./shops.js";
import type { LightBack } from "./lightBack.js";
import type { Keys } from "./keys.js";
import type { Training } from "./training.js";
import type { PartyWaits } from "./partyWaits.js";
import type { Search } from "./search.js";
import type { Doors } from "./doors.js";
import type { Answers } from "./answers.js";
import type { Fight } from "./fight.js";

export interface Parts {
  /** The lines it sends and what the game said back (stop, the send, held and landed lines). */
  lines: Lines;
  /** The route searches, the rooms and exits they avoid, and the deadly rooms they go round. */
  ways: Ways;
  /** The plan for the current goal, the lap's route, a re-plan after a surprise, and setting out. */
  planner: Planner;
  /** A flight from a fight, a back-off to a safe room, and an attack by another player. */
  flight: Flight;
  /** The bank trips, the deposit and withdrawal, and the coins a lap's tolls take. */
  purse: Purse;
  /** The members' toll coins and key items, asked for before the way that takes them. */
  partyFunds: PartyFunds;
  /** The shop trips (a key item, gear, a light, the starter kit, Sell Over and Restock To). */
  shops: Shops;
  /** A loop's lost light bought back, or the safe stop when none is to be had. */
  light: LightBack;
  /** A key fetched from a floor or a monster's lair, and picked up on the way. */
  keys: Keys;
  /** The trainer trips, the stat training and a member's request for a trainer. */
  training: Training;
  /** The holds for the party at typed exits and past key gates. */
  partyWaits: PartyWaits;
  /** The searches for a hidden exit and the traps disarmed on the way, with the party's help. */
  search: Search;
  /** A shut door or other obstacle worked until it opens, is gone round, or is given up. */
  doors: Doors;
  /** The answer to the last line, whether a move landed, and what a refusal means. */
  answers: Answers;
  /** The decisions in and about a fight (heals and aid, the foes here, the opener, a crowd). */
  fight: Fight;
  /** The runner's own next step along the route (`TravelRunner.walk`). */
  walk: (v: TravelView, kind?: StepKind) => void;
}
