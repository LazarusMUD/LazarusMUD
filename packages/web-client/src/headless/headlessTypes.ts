// The headless client's run types, options and waits (split from HeadlessClient.ts, move-only: SYS-platform-beta/hot-file-splits-second-tier).
import type { RoomHurtsFile } from "@lazarus/automation/nav/roomHurts";
import type { GameState } from "@lazarus/automation/model/stream/game-state";
import type { RoomGraph } from "@lazarus/automation/model/stream/room-graph";
import type { NavCatalog } from "@lazarus/automation/nav/catalog";
import { startLap, type RunPick } from "@lazarus/automation/nav/offline";
import { botStartBand } from "@lazarus/automation/nav/planLoops";
import type { PlanAnswer, PlanAsk } from "./planner.js";
import type { LootTrade, MonsterRule, TravelSettings, TravelStatus } from "@lazarus/automation/nav/travel";
import type { OneWayChoice } from "@lazarus/automation/nav/routeJumps";
import { parseSettings } from "../nav/travelStore.js";

/**
 * What a headless run plays (ADR-0027 decision 3): an entry of the catalogue by id; a place that is no catalogue entry (a
 * room tapped on the map: its whole entry); or a loop the player saved, by id from the account's travel store (loaded from
 * the server by the settings sync) or as its whole entry. With the travel settings, monster rules and item list the run
 * started with.
 */
export interface RunSpec {
  pick: RunPick | PlannedPick;
  /** Read as the tab reads its stored settings (`parseSettings`): missing or malformed fields take the defaults. */
  settings: Partial<TravelSettings>;
  monsters: Record<string, MonsterRule>;
  loot: string[];
  lootLimits?: Record<string, number>;
  /** The Loot rows' Sell Over / Restock To / Restock At (automation-item-economy). */
  lootTrade?: Record<string, LootTrade>;
  /** The one-way choice the tab's run carried (`OfflineRunSpec.oneWay`): the runner plans with it (`withOneWay`). */
  oneWay?: OneWayChoice;
  /** The player's yes to deadly rooms the tab's run carried (`OfflineRunSpec.deadlyOk`). */
  deadlyOk?: true;
  /** The lap the tab's run was on (`OfflineRunSpec.lap`); absent = 1 (`startLap`). */
  lap?: number;
  /** The last light it carried (`OfflineRunSpec.light`); absent = none (`runLight`). */
  light?: string;
  /** The rooms Skip the Boss left off the loop's lap (`OfflineRunSpec.skipRooms`): left off this runner's lap too. */
  skipRooms?: string[];
}

/**
 * A loop the planner worker makes for the character where it stands (SYS-platform-beta/bots-session-path, ADR-0031 d6): a
 * bot's run. The band is `botStartBand` (`defaultBand` of the character's level unless given); the lap is the Make a loop form's default.
 * The planner's loop the fewest other runners hunt (`spread.ts`, best first on a tie) is played as a saved loop would be.
 */
export interface PlannedPick {
  kind: "planned";
  band?: { min: number; max: number };
  budget?: number;
  /** Stay in the level-gated pocket the character stands in while its gate lets it in (`GenerateRequest.pocket`; bots). */
  pocket?: boolean;
  /** No lap monster whose hardest blow is over this (`GenerateRequest.maxHit`; bots, engine governor.ts `botPicks`). */
  maxHit?: number;
  /**
   * Outside the level-gated pocket at a level it admits, walk back in first, by a route with no room over `maxHit`, then
   * plan as usual; with no such route the run refuses (SYS-platform-beta/bots-under-4-outside-pocket, owner 2026-11-21).
   */
  returnToPocket?: boolean;
  /**
   * An engine bot's run (engine governor.ts `botPicks`), never a player's: it plans, walks and rests round the rooms whose own
   * spell hurts this character (`nav/roomHurts.ts`, SYS-platform-beta/bots-hurting-rooms).
   */
  bot?: boolean;
}

/** One death in an offline run, as the character saw it: where, what it was fighting, what it wore (the card's lines). */
export interface RunDeath {
  room: string;
  roomName: string;
  /** The monster it was fighting when arrived; empty when none. */
  fighting: string;
  /** Who struck the last blow that hurt it in this room (`GameState.lastHitBy`); empty when none (offline-killer-line). */
  killedBy: string;
  gear: string[];
  at: number;
}

/**
 * What an offline run gained so far, from the tab's own session tallies (`GameState` `sessionXp`, `sessionKills`,
 * `sessionCopper`, `sessionLoot`, the yield records' source) less where they stood when the run started (ADR-0027 decision 5).
 */
export interface RunTally {
  xp: number;
  kills: number;
  copper: number;
  items: Record<string, number>;
  deaths: RunDeath[];
}

/** How long a wind-down waits between tries of `quit` (the engine's quit takes 6 ticks; a refusal at HP below 1 is retried). */
// cap: internal the engine's quit takes 6 ticks
export const QUIT_RETRY_MS = 15_000;
/** How long a planned start with no room known waits for the room its `l` asks for (`awaitRoom`). */
// cap: safety wait for a room answer
export const ROOM_WAIT_MS = 10_000;
/** How long a run that needs Agility waits for the stat screen its own `st` asked for, before it starts without (nav-jump-agility-needs-st). */
// cap: safety wait for a stats answer
export const STAT_WAIT_MS = 10_000;
export interface RoomWait { spec: RunSpec; done: (refused: string | null) => void; timer: unknown }
/** A run waiting for the stat screen (`awaitStat`): the same shape as a room wait. */
export type StatWait = RoomWait;

/** Moves a wind-down makes out of danger (back the way it came, else to a calm room next door) before it quits where it stands. */
export const WIND_MOVES = 6;
/** Rooms the character came through that a wind-down can walk back along. */
export const TRAIL_ROOMS = 40;
/** How long a room where a player attacked stays off a wind-down's way (the attacker may still be there). */
// cap: safety how long a player-kill room is remembered
export const PVP_ROOM_MS = 5 * 60_000;
/** A move not answered by a new room in this long is given up. */
// cap: safety wait for a move to land
export const MOVE_WAIT_MS = 4_000;

export interface HeadlessClientOptions {
  /** One JSON frame to the engine (the browser's `ws.send`). */
  send(frame: string): void;
  graph: RoomGraph;
  catalog: NavCatalog | null;
  /** The rooms that hurt, read for a bot's run only (`PlannedPick.bot`). */
  hurts?: RoomHurtsFile | null;
  /** The wall clock the runner's timeouts read; injectable for tests. */
  now?: () => number;
  /** The runner's status changed (a new run, a lap, a stop and why). */
  onStatus?(status: TravelStatus): void;
  /**
   * The account the character belongs to. With it, the tab's settings sync runs on this connection: the character's found
   * exits, learned danger and the account's saved loops load from the server before a run starts, and what the run learns
   * is saved back as the tab saves it. Without it (a test signed in by password) the stores start empty.
   */
  account?: string | null;
  /** Timers for the settings sync; default the global ones. */
  setTimer?(fn: () => void, ms: number): unknown;
  clearTimer?(handle: unknown): void;
  /**
   * A debug line for the operator's log (the engine's `OFFLINE_TRACE`): each room the character comes into, each command the
   * run types, and each wind-down step with why (a retrace or a calm exit, then the `quit`).
   */
  trace?(event: string, fields: Record<string, unknown>): void;
  /** The planner worker (the host's `plannerClient`), for a `planned` pick; without it that pick is refused. */
  plan?(ask: PlanAsk): Promise<PlanAnswer>;
  /**
   * How many other runners in this worker hunt any of `rooms` (the host's count): a planned run takes the planner's lap the
   * fewest share (SYS-platform-beta/bots-loop-spread). Without it the planner's best is played.
   */
  crowd?(rooms: ReadonlySet<string>): number;
  /** Whether a person hunts in `rooms` (the host's `personHunts`): a bot's planned run leaves such a lap to them. */
  taken?(rooms: ReadonlySet<string>): boolean;
}
