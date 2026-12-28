// SYS-platform-beta/test-telemetry-runner-stops: why a Travel / loop run stopped, as one short fixed key.
//
// The web client's runner (nav/travel.ts `stop`) and the engine's away autopilot (the same runner, in the headless worker) both
// stop with a line of prose. Only the key below ever leaves the client or reaches the telemetry store: never the prose, which
// can hold a room, monster or item name. The client classifies its own stop line with `runnerStopKey`; the server classifies the
// away run's note with the same function and checks every client report against `RUNNER_STOP_KEYS` (`cleanRunnerKey`).

export const RUNNER_STOP_KEYS = [
  "no_route", // no way to the goal (or around a blocked step)
  "need_key", // the way on needs a key nobody sells and none is on the floor
  "no_safe_room", // HP is low or the room hurts, and no safe room is in reach
  "lethal_step", // the next step could kill the character, even at full health, or it hurts too much to rest first
  "held", // held, can't move
  "low_hp", // down, or too hurt to go on
  "attacked", // another player attacked, or a door kept getting bashed
  "crowded", // too many monsters to get past
  "moved", // something moved the character
  "unknown_room", // the client did not know which room this is
  "refused_exit", // an exit would not open, needs the room clear, a jump missed, or a party member did not come through
  "game_refused", // the game refused or did not answer (a deposit, a purchase, training, a rest)
  "carry_limit", // a pickup or purchase would pass the carry limit
  "toll", // a toll could not be paid
  "key_hunt", // a hunted item never dropped
  "typed_command", // the player typed a command that takes the run
  "by_hand", // the player pressed Stop
  "other",
] as const;
export type RunnerStopKey = (typeof RUNNER_STOP_KEYS)[number];

/** What a tab run reports when it begins (not a stop: it only marks "automation active" for the death count). */
export const RUNNER_START_KEY = "start";

const RULES: readonly [RegExp, RunnerStopKey][] = [
  [/you haven't seen/, "need_key"],
  [/no route|no way around|isn't known/, "no_route"],
  [/safe room|nowhere safe/, "no_safe_room"],
  [/would kill you|could take \d+ hp/, "lethal_step"],
  [/held and can't move/, "held"],
  [/you're down|you died|too hurt/, "low_hp"],
  [/too many monsters/, "crowded"],
  [/attacked/, "attacked"],
  [/you moved/, "moved"],
  [/which room/, "unknown_room"],
  [/won't open|needs this room clear|key door|missed the jump|drop through|can follow again/, "refused_exit"],
  [/didn't take|didn't answer|refused|didn't happen/, "game_refused"],
  [/carry limit/, "carry_limit"],
  [/toll/, "toll"],
  [/dropped the/, "key_hunt"],
  [/you typed/, "typed_command"],
  [/^stopped\.?$|by hand/, "by_hand"],
];

/** A runner's stop line as its key. Only used on the line the runner itself wrote; unmatched = "other". */
export function runnerStopKey(note: string): RunnerStopKey {
  const text = String(note).toLowerCase();
  for (const [re, key] of RULES) if (re.test(text)) return key;
  return "other";
}

/** A key a client sent: one of the fixed keys (or the start mark), else "other". Free text is never kept. */
export function cleanRunnerKey(raw: unknown): RunnerStopKey | typeof RUNNER_START_KEY {
  if (raw === RUNNER_START_KEY) return RUNNER_START_KEY;
  return typeof raw === "string" && (RUNNER_STOP_KEYS as readonly string[]).includes(raw) ? (raw as RunnerStopKey) : "other";
}

/** A session's counted stops: a short burst, then one per five seconds (a real run cannot stop faster; a client could lie faster). */
export const RUNNER_EVENT_RATE = { perSecond: 0.2, burst: 3 } as const;

/**
 * What the tab's runner reports on a status change: "start" when a run begins, the stop key when it ends, else null. The one
 * place a tab run stops is `TravelRunner.stop` (web-client nav/travel.ts), which emits a status with `running: false`.
 */
export function runnerReportKey(wasRunning: boolean, status: { running: boolean; note: string }): string | null {
  if (!wasRunning && status.running) return RUNNER_START_KEY;
  if (wasRunning && !status.running) return runnerStopKey(status.note);
  return null;
}
