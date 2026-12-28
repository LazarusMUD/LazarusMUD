import type { GameState } from "@lazarus/automation/model/stream/game-state";
import type { TravelStatus } from "@lazarus/automation/nav/travel";
import type { RunnerStatus } from "@lazarus/automation/automation/runner";
import type { AutoCombatStatus } from "@lazarus/automation/automation/autocombat";

/**
 * SYS-platform-beta/bug-report-automation-state (s556 kic: a loop that would not start after a relogin, with no server-side
 * witness): what the page's drivers were doing when the report was written, so a stuck run needs no relay from the player.
 * The engine keeps only these keys (engine platform/bugReports.ts `automationPart`). No other player's name goes in it (bug
 * reports may be forwarded to a tracker, bug-report-other-speech): the party is its size and this character's place in it.
 */
export interface BugReportAutomation {
  /** Travel's run (a loop or a trip): what it heads for, its lap and its note. */
  travel: { running: boolean; kind: string; target: string; lap: number; note: string; trip: boolean; notice?: string } | null;
  /** Why Travel can't run here (the server's options), when it can't. */
  travelBlocked: string | null;
  /** The Automation panel's runner (a path). */
  runner: { running: boolean; path: string; lap: number; step: number; note: string } | null;
  autoCombat: { on: boolean; note: string } | null;
  /** What the page believed of the fight and the room: a stale `inCombat` froze kic's run (resume-fresh-entry-stale-state). */
  inCombat: boolean;
  resting: boolean;
  roomDark: boolean;
  /** Too-dark room lines seen this session. */
  tooDark: number;
  monstersHere: number;
  party: { size: number; leading: boolean } | null;
}

export function bugReportAutomation(
  state: GameState,
  travel: TravelStatus | null | undefined,
  travelBlocked: string | null | undefined,
  runner: RunnerStatus | null | undefined,
  autoCombat: AutoCombatStatus | null | undefined,
): BugReportAutomation {
  const party = state.party;
  return {
    travel: travel
      ? {
        running: travel.running, kind: travel.kind, target: travel.target, lap: travel.lap, note: travel.note, trip: !!travel.trip,
        ...(travel.notice ? { notice: travel.notice } : {}),
      }
      : null,
    travelBlocked: travelBlocked || null,
    runner: runner ? { running: runner.running, path: runner.path, lap: runner.lap, step: runner.step, note: runner.note } : null,
    autoCombat: autoCombat ? { on: autoCombat.on, note: autoCombat.note } : null,
    inCombat: state.inCombat,
    resting: state.resting,
    roomDark: state.roomDark,
    tooDark: state.tooDark,
    monstersHere: state.monstersInRoom.length,
    party: party ? { size: party.members.length, leading: !party.following } : null,
  };
}
