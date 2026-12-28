/**
 * SYS-platform-beta/client-runner-pure-modules slice 6: the walk-on phase's empty-lap wait (after a lap that showed no monster,
 * wait in a spawn room on the loop until one shows or the room's spawn wait is up) as a pure function over a plain input.
 * `TravelRunner` keeps the `emptyLap` flag and the wait, and carries the step out (hold with a note, or walk on).
 */

/** The wait in a spawn room: the room it began in, and when it ends (ms). */
export interface EmptyWait {
  room: string;
  until: number;
}

export interface EmptyLapIn {
  /** The last lap showed no monster, and the run is on a loop's lap leg. */
  emptyLap: boolean;
  room: string;
  /** Monsters in view here. */
  monsters: number;
  /** The room's spawn wait (ms), asked only while no wait is under way; undefined off a spawn room. */
  spawnWaitMs: number | undefined;
  wait: EmptyWait | null;
  now: number;
}

export type EmptyLapStep =
  /** Nothing to do here: walk on, flag and wait as they are (no empty lap, or not a spawn room yet). */
  | { kind: "go" }
  /** The wait is over (a monster showed, the time ran out, or the walk left the room): clear the flag and walk on. */
  | { kind: "clear" }
  /** Wait here: keep `wait`, show `note`. */
  | { kind: "hold"; wait: EmptyWait; note: string };

export function emptyLapStep(i: EmptyLapIn): EmptyLapStep {
  if (!i.emptyLap) return { kind: "go" };
  if (i.monsters > 0) return { kind: "clear" };
  let wait = i.wait;
  if (!wait) {
    if (i.spawnWaitMs === undefined) return { kind: "go" };
    wait = { room: i.room, until: i.now + i.spawnWaitMs };
  }
  const left = wait.until - i.now;
  if (wait.room !== i.room || left <= 0) return { kind: "clear" };
  return { kind: "hold", wait, note: `no monsters this lap: waiting here for one (${Math.ceil(left / 1000)} s at most)` };
}
