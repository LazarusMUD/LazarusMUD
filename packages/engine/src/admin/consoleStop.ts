// The admin console's Stop game server, its decisions only (console.ts is the host script that runs docker; this part is
// pure so it is tested): SYS-platform-beta/stop-restart-warnings and SYS-platform-beta/edge-stop-now-holds-clients (F43).
import type { CliResult } from "../platform/adminConsole.js";

/** The engine's `status` fields the pending-stop watcher reads; undefined = the engine did not answer. */
export interface StopStatus {
  restartIn?: number | null;
  restartStop?: boolean;
  stopDue?: boolean;
}

/** Past this, a stop now is carried out whatever the engine says (a timed stop: two minutes past its time). */
// cap: engineering stop-now grace
export const STOP_NOW_GRACE_MS = 30_000;
// cap: engineering timed-stop grace
const TIMED_GRACE_MS = 2 * 60_000;
/** How soon the watcher looks again: a stop now is due on the engine's next tick. */
export const pollMs = (minutes: number | undefined) => (minutes === 0 ? 1_500 : 5_000);

/**
 * One watcher pass. `stop`: the engine has marked the stop (stopDue), or it stopped answering past the time, or the plan
 * is overdue (a stop now: half a minute; timed: two minutes); `drop`: the engine shows no stop countdown (cancelled or
 * replaced in the game); `wait`: look again.
 */
export function pendingStopVerdict(st: StopStatus | undefined, lateMs: number, minutes: number | undefined): "stop" | "drop" | "wait" {
  if (st?.stopDue || (!st && lateMs > STOP_NOW_GRACE_MS) || lateMs > (minutes === 0 ? STOP_NOW_GRACE_MS : TIMED_GRACE_MS)) return "stop";
  if (st && !(st.restartStop && st.restartIn !== null && st.restartIn !== undefined)) return "drop";
  return "wait";
}

/**
 * F43: a stop now is a 0-minute timed stop, so the engine marks it a real stop (stopDue) before the SIGTERM, and the edge
 * closes its clients 1000 instead of holding them as for a restart. `countdown` queues `restart in 0 --stop --wait` and
 * starts the watcher. An engine that does not take the verb is stopped at once, as before the edge; its cancel is queued
 * behind the verb, since a boot runs what it finds in the queue (s405).
 */
export async function stopAtOnce(d: {
  countdown(): Promise<CliResult>;
  cancel(): Promise<unknown>;
  stopNow(): Promise<CliResult>;
}): Promise<CliResult> {
  const r = await d.countdown();
  if (r.code === 0) return { code: 0, stdout: "stopping now", stderr: "" };
  await d.cancel();
  return d.stopNow();
}
