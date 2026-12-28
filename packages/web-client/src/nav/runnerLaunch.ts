/**
 * SYS-platform-beta/client-runner-pure-modules slice 1: the one place a Travel run's runner is built, for the Travel tab
 * (`useTravel`: start and resume) and the autopilot (`HeadlessClient.start`) alike. Each side passes what differs (how a line
 * is sent, where a status goes, its clock, danger rooms, party teller, link signal); the order of the wiring (build, arm every
 * `share*`, watch the link, then the first look or the refused pick-up's stop) lives here once, so the two cannot drift.
 */
import type { NoEffectMemory } from "@lazarus/automation/automation/noEffect";
import type { PartyTeller } from "@lazarus/automation/model/partySignal";
import type { RoomGraph } from "@lazarus/automation/model/stream/room-graph";
import { type Traveller } from "@lazarus/automation/nav/route";
import { withOneWay, type OneWayChoice } from "@lazarus/automation/nav/routeJumps";
import type { StatKey } from "@lazarus/automation/nav/stats";
import { TravelRunner, type LootList, type MonsterRule, type MoveInFlight, type TravelSettings, type TravelStatus, type TravelTarget, type TravelView } from "@lazarus/automation/nav/travel";
import type { HurtingRooms } from "@lazarus/automation/nav/roomHurts";
import { armRunner, type RunnerShares } from "./keyOffers.js";

/** What a run is: where it goes, its settings, monster rules and item list. */
export interface LaunchRun {
  target: TravelTarget;
  settings: TravelSettings;
  monsters: ReadonlyMap<string, MonsterRule>;
  loot: LootList;
}

export interface RunnerLaunch {
  run: LaunchRun;
  graph: RoomGraph;
  /** The traveller now (`travellerOf`); the run's one-way choice is laid over it at each plan. */
  traveller: () => Traveller;
  oneWay?: OneWayChoice;
  /** The player's yes, for this run, to a way through deadly rooms (`TravelRunner.deadlyOk`). */
  deadlyOk?: boolean;
  /** A bot's own hurting rooms (`TravelRunner.hurting`); absent for every player's run. */
  hurting?: HurtingRooms;
  send: (command: string, opts?: { echo?: boolean }) => number;
  onStatus: (status: TravelStatus) => void;
  now: () => number;
  lap: number;
  /** The last light the run had before this runner (`TravelStatus.light`). */
  light?: string;
  submitStats?: (stats: Record<StatKey, number>) => void;
  danger: { rooms: ReadonlyMap<string, string>; learn?: (room: string, why: string) => void; lethal: ReadonlyMap<string, string> };
  tell: PartyTeller;
  /** The connection's no-effect memory; absent = the runner keeps its own. */
  noEffect?: NoEffectMemory;
  /** The key and drop sources `armRunner` hands over (the run's own monster rules are added here). */
  shares: Omit<RunnerShares, "rules">;
  /** The move the run before this one has on its way (`TravelRunner.after`). */
  after?: MoveInFlight | null;
  /** The page's link-quiet signal (`LinkHold`); the autopilot has none. */
  linkQuiet?: () => boolean;
  /** The view of the game now: the runner's first look. */
  view: () => TravelView;
  /** A refused pick-up (reloadResume.ts): the runner is stopped with this note and gets no first look, so it sends nothing. */
  stopped?: string;
}

/** Builds, arms and starts a run's runner (see the file note). */
export function launchRunner(l: RunnerLaunch): TravelRunner {
  const { run } = l;
  const runner = new TravelRunner(run.target, run.settings, l.graph, () => withOneWay(l.traveller(), l.oneWay), run.monsters, run.loot,
    l.send, l.onStatus, l.now, l.lap, l.submitStats, l.danger, l.tell, l.noEffect);
  runner.deadlyOk = l.deadlyOk === true;
  runner.light = l.light;
  runner.after = l.after ?? null;
  if (l.hurting) runner.hurting = l.hurting;
  const quiet = l.linkQuiet;
  if (quiet) runner.link.watch(() => quiet());
  armRunner(runner, { ...l.shares, rules: run.monsters });
  if (l.stopped !== undefined) runner.stop(l.stopped);
  else runner.update(l.view());
  return runner;
}
