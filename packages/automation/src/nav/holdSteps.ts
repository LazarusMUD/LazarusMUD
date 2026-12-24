/**
 * SYS-platform-beta/client-runner-pure-modules slice 7: the hold phase's steps (the lap's coins, and what a held run does
 * while it waits) as pure functions over a plain input. `TravelRunner` keeps the coin split, the buffs, the party reads and
 * the rest state, and carries the step out (send the line, stop, hold with a note, ask for an idle rest).
 */

export interface LapCoinsIn {
  /** A monster here the run fights: the coins wait until it is gone. */
  foe: boolean;
  /** The coin split's next line (party-coin-split), asked after the lap's end was told. */
  share: string | null;
  /** The run was asked to finish after this lap. */
  finishing: boolean;
  lap: number;
}

export type LapCoinsStep =
  /** Nothing to share and not finishing: on to the buffs. */
  | { kind: "go" }
  /** Send `command` (SHARE ends sneak too, so before the re-arm and the sneak). */
  | { kind: "share"; command: string; note: string }
  /** The last lap's coins are shared: stop with `why`. */
  | { kind: "done"; why: string };

export function lapCoinsStep(i: LapCoinsIn): LapCoinsStep {
  if (i.foe) return { kind: "go" };
  if (i.share) return { kind: "share", command: i.share, note: "sharing this lap's coins" };
  if (i.finishing) return { kind: "done", why: `Done: ${i.lap} laps.` };
  return { kind: "go" };
}

export interface HoldIn {
  /** Why the run holds (blind, or the party's hold), or null when nothing holds it. */
  hold: string | null;
  /** A blind run's look line, when one is due. */
  look: string | null;
  /** A fight, a monster the run fights, or anything hostile here: no idle rest. */
  busy: boolean;
}

export type HoldStep =
  /** Nothing holds the run: on with the loop or the trip. */
  | { kind: "go" }
  /** Send the blind look, holding with `note`. */
  | { kind: "look"; note: string; command: string }
  /** Hold with `note`; when `rest`, top up while the party waits (SYS-platform-beta/party-wait-rests). */
  | { kind: "hold"; note: string; rest: boolean };

export function holdStep(i: HoldIn): HoldStep {
  if (i.hold === null) return { kind: "go" };
  if (i.look) return { kind: "look", note: i.hold, command: i.look };
  return { kind: "hold", note: i.hold, rest: !i.busy };
}
