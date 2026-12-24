/**
 * SYS-platform-beta/addon-host-core (ADR-0042 rule 5 "jobs"; addon-api 1.11.0 `AddonJobs`): the jobs core runs for an
 * add-on in the console host. One runner per loaded add-on (loader.ts makes it and hands it in `AddonContext.jobs`).
 *
 *  - `every(name, minutes, run)`: a timer every period, the first one period from now; `at(name, when, run)`: once.
 *  - One lane per add-on: a job that comes due while another of the same add-on runs waits in line (once); a repeating
 *    job whose own last run is still running or waiting skips that turn (`addon_job_skipped`).
 *  - A throw or a rejected promise is logged (`addon_job_failed`) and the job keeps its timer. A run past `JOB_LATE_MS`
 *    is logged once (`addon_job_late`) and still holds the lane: JS cannot stop it; its signal is the add-on's way out.
 *  - `stop()` (the console's shutdown, loader.ts `stopAddons`, before the add-on's own `stop`): no timer fires again,
 *    every signal aborts, the line is dropped; it resolves when the run under way ends (the caller caps the wait).
 *
 * Host pacing, not game pacing (ADR-0015): nothing here touches the game's tick. The clock is injected (tests run on a
 * fixed clock); the system clock's timers are unref'd so a job never keeps the console alive on its own.
 */
import type { AddonJobInfo, AddonJobRun, AddonJobs } from "@lazarus/addon-api";

/** Core's copies of the API's limits (`@lazarus/addon-api`; jobs.test.ts holds them equal). */
// cap: input add-on jobs per add-on
export const ADDON_JOBS_MAX = 20;
// cap: input longest add-on job interval, one week
export const ADDON_JOB_EVERY_MAX = 7 * 24 * 60;
/** How long a run may take before the log says so. */
// cap: engineering add-on job counts as late
export const JOB_LATE_MS = 10 * 60_000;
/** setTimeout's longest wait; a later time arms again when this one fires. */
// cap: engineering setTimeout max, 2^31-1 ms
const MAX_TIMER_MS = 2 ** 31 - 1;
const NAME = /^[a-z0-9][a-z0-9-]{0,39}$/;

export interface JobClock {
  now(): Date;
  setTimer(fn: () => void, ms: number): unknown;
  clearTimer(handle: unknown): void;
}

export const systemJobClock: JobClock = {
  now: () => new Date(),
  setTimer: (fn, ms) => {
    const t = setTimeout(fn, ms);
    t.unref?.();
    return t;
  },
  clearTimer: (h) => clearTimeout(h as ReturnType<typeof setTimeout>),
};

export interface AddonJobRunner extends AddonJobs {
  /** Stop every job; resolves when the run under way (if any) ends. */
  stop(): Promise<void>;
}

interface Job {
  name: string;
  kind: "every" | "at";
  minutes?: number;
  /** When the timer fires next (ms); undefined once an `at` job fired. */
  next?: number;
  run: AddonJobRun;
  ctl: AbortController;
  timer?: unknown;
}

const why = (e: unknown) => (e instanceof Error ? e.message : String(e)).slice(0, 300);

export function addonJobRunner(addon: string, o: { clock?: JobClock; log?: (line: Record<string, unknown>) => void } = {}): AddonJobRunner {
  const clock = o.clock ?? systemJobClock;
  const log = o.log ?? ((line) => console.log(JSON.stringify(line)));
  const jobs = new Map<string, Job>();
  const line: Job[] = [];
  let running: Job | undefined;
  let current: Promise<void> | undefined;
  let stopped = false;

  const live = (j: Job) => jobs.get(j.name) === j;

  const armFor = (j: Job): void => {
    if (j.next === undefined) return;
    const wait = Math.max(0, j.next - clock.now().getTime());
    j.timer = clock.setTimer(() => {
      j.timer = undefined;
      if (stopped || !live(j)) return;
      if (j.next !== undefined && clock.now().getTime() < j.next) return armFor(j); // a long wait, in pieces
      due(j);
    }, Math.min(wait, MAX_TIMER_MS));
  };

  const due = (j: Job): void => {
    if (j.kind === "every") {
      j.next = (j.next ?? clock.now().getTime()) + j.minutes! * 60_000;
      // a turn missed while the process slept is not run twice: the next one is from now
      if (j.next <= clock.now().getTime()) j.next = clock.now().getTime() + j.minutes! * 60_000;
      armFor(j);
      if (running === j || line.includes(j)) {
        log({ event: "addon_job_skipped", addon, job: j.name });
        return;
      }
    } else {
      j.next = undefined;
    }
    line.push(j);
    pump();
  };

  const pump = (): void => {
    if (running || stopped) return;
    let j: Job | undefined;
    while ((j = line.shift()) && !live(j));
    if (!j) return;
    const job = j;
    running = job;
    let late: unknown = clock.setTimer(() => {
      late = undefined;
      log({ event: "addon_job_late", addon, job: job.name, minutes: JOB_LATE_MS / 60_000 });
    }, JOB_LATE_MS);
    current = (async () => {
      try {
        await job.run(job.ctl.signal);
      } catch (e) {
        log({ event: "addon_job_failed", addon, job: job.name, error: why(e) });
      } finally {
        if (late !== undefined) clock.clearTimer(late);
        running = undefined;
        current = undefined;
        if (job.kind === "at" && live(job)) jobs.delete(job.name);
        pump();
      }
    })();
  };

  const drop = (j: Job): void => {
    if (j.timer !== undefined) clock.clearTimer(j.timer);
    j.timer = undefined;
    j.ctl.abort();
    jobs.delete(j.name);
  };

  const set = (j: Job): void => {
    if (stopped) throw new Error("jobs are stopped (the console is shutting down)");
    if (!NAME.test(j.name)) throw new Error(`job name "${String(j.name).slice(0, 60)}" must be lower-case letters, digits and dashes (at most 40)`);
    const old = jobs.get(j.name);
    if (!old && jobs.size >= ADDON_JOBS_MAX) throw new Error(`an add-on may hold at most ${ADDON_JOBS_MAX} jobs`);
    if (typeof j.run !== "function") throw new Error(`job ${j.name} has nothing to run`);
    if (old) {
      // a run under way finishes; only its timer and its place in line go
      if (old.timer !== undefined) clock.clearTimer(old.timer);
      old.timer = undefined;
      jobs.delete(old.name);
    }
    jobs.set(j.name, j);
    armFor(j);
  };

  return {
    every(name, minutes, run) {
      if (!Number.isInteger(minutes) || minutes < 1 || minutes > ADDON_JOB_EVERY_MAX)
        throw new Error(`job ${name}: every must be a whole number of minutes from 1 to ${ADDON_JOB_EVERY_MAX}`);
      set({ name, kind: "every", minutes, next: clock.now().getTime() + minutes * 60_000, run, ctl: new AbortController() });
    },
    at(name, when, run) {
      const t = when instanceof Date ? when.getTime() : typeof when === "string" ? Date.parse(when) : NaN;
      if (!Number.isFinite(t)) throw new Error(`job ${name}: at needs a Date or an ISO time`);
      set({ name, kind: "at", next: t, run, ctl: new AbortController() });
    },
    cancel(name) {
      const j = jobs.get(name);
      if (!j) return false;
      drop(j);
      return true;
    },
    list(): AddonJobInfo[] {
      return [...jobs.values()].map((j) => ({
        name: j.name,
        kind: j.kind,
        ...(j.minutes !== undefined ? { minutes: j.minutes } : {}),
        ...(j.next !== undefined && running !== j ? { next: new Date(j.next).toISOString() } : {}),
        running: running === j,
      }));
    },
    stop() {
      stopped = true;
      for (const j of [...jobs.values()]) drop(j);
      running?.ctl.abort(); // a replaced or cancelled job's run already had its own signal
      line.length = 0;
      return current ?? Promise.resolve();
    },
  };
}
