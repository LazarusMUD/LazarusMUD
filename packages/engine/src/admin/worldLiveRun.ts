/**
 * SYS-platform-beta/make-live-card-stale-after: what the Worlds card shows between pressing Make Live and the job's first
 * write of world-live.json. The job runs in its own process and needs a moment to start; until then the file still holds the
 * run before it (or nothing), so a card that read it then saw no run going and stopped looking.
 */

/** A Make Live this console started: `at` = when (ms). */
export interface StartedRun { id: string; name: string; at: number }
/** world-live.json, as far as this reads it (deploy/world-live.mjs newState). */
export interface WorldLiveState { status?: string; pid?: number; startedAt?: string }

/** cap: engineering a job that has written nothing after this long did not start (it writes its state first thing) */
export const START_MS = 30_000;

/** True while the job started at `started` has not written its own state yet and may still. */
export function starting(st: WorldLiveState | null, started: StartedRun | undefined, now: number): boolean {
  return !!started && !wrote(st, started) && now - started.at < START_MS;
}
const wrote = (st: WorldLiveState | null, started: StartedRun): boolean => Date.parse(st?.startedAt ?? "") >= started.at;

/** The run the card shows. `alive` = the process named in `st` runs. */
export function worldLiveRun(st: WorldLiveState | null, alive: boolean, started: StartedRun | undefined, now: number): unknown {
  if (started && !wrote(st, started)) {
    const run = { id: started.id, name: started.name, close: null, steps: [] };
    return starting(st, started, now)
      ? { ...run, status: "running", message: "", endedAt: null }
      : { ...run, status: "failed", message: "It did not start, and nothing was changed. Try again.", endedAt: new Date(started.at + START_MS).toISOString() };
  }
  return st && st.status === "running" && !alive ? { ...st, interrupted: true } : st;
}
