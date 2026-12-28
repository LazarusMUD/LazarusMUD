/**
 * SYS-platform-beta/beta-daily-restart-tick-alert: two host guards for the private beta while the tick-time drift (A6,
 * SYS-platform-beta/vps-tick-ms-150-bots) is open. Platform work with no vanilla counterpart (ADR-0021).
 *   1. DAILYRESTART: an operator-set local time (server zone); the existing timed-restart countdown starts 10 minutes before it.
 *   2. TICKALERT: a rolling 5-minute p99 of tick time; `tick_slow` / `tick_ok` log records the watchdog turns into an issue.
 * The vanilla nightly cleanup (world/nightlyCleanup.ts) is untouched; a restart inside its window would skip that night's
 * cleanup (the cleanup timer does not catch up after boot), so such a time is refused.
 */
import type { Subsystem } from "../loop.js";
import type { Clock } from "../util/rng.js";
import { wallMinuteOfDay } from "./serverZone.js";
import { log } from "@lazarus/protocol/log";

/** Mirrors world/nightlyCleanup.ts CLEANUP_GRACE_MINUTES (not imported: sysopOptions would import a cycle). */
const CLEANUP_RUNS_AFTER = 10;
/** The cleanup window: CLEANUP to CLEANUP + 20 minutes (the run is at +10; a restart then or just after would lose it). */
export const CLEANUP_WINDOW_MINUTES = 20;
/** The countdown starts this long before the restart time. */
export const DAILY_RESTART_LEAD_MINUTES = 10;

const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;
const minutesOf = (t: string): number => { const [h, m] = t.split(":").map(Number); return h * 60 + m; };

/** The restart's minute of the day, or null when DAILYRESTART is off (empty, "off", anything that is not HH:MM). */
export function dailyRestartMinute(value: string): number | null {
  return HHMM.test(value.trim()) ? minutesOf(value.trim()) : null;
}

/** True when a restart at `restartTime` lands in the cleanup window of `cleanupTime` (both HH:MM). */
export function inCleanupWindow(restartTime: string, cleanupTime: string): boolean {
  if (!HHMM.test(restartTime) || !HHMM.test(cleanupTime)) return false;
  const into = (minutesOf(restartTime) - minutesOf(cleanupTime) + 1440) % 1440;
  return into < CLEANUP_WINDOW_MINUTES;
}

/** Console check for DAILYRESTART: an error line, or null when the value is acceptable. */
export function dailyRestartError(value: string, cleanupTime: string): string | null {
  const v = value.trim();
  if (v === "" || /^off$/i.test(v)) return null;
  if (!HHMM.test(v)) return "DAILYRESTART must be off or a time HH:MM (00:00 to 23:59)";
  if (inCleanupWindow(v, cleanupTime)) {
    return `DAILYRESTART ${v} falls in the nightly cleanup window (${cleanupTime} to ${CLEANUP_WINDOW_MINUTES} minutes after it; the cleanup runs at ${CLEANUP_RUNS_AFTER} minutes after). Pick a time outside it`;
  }
  return null;
}

export interface DailyRestartDeps {
  clock: Clock;
  /** The DAILYRESTART option, read each pass. */
  time: () => string;
  /** The CLEANUP option, read each pass (the window is re-checked at schedule time). */
  cleanupTime: () => string;
  /** True while a restart, stop or maintenance close is already pending. */
  pending: () => boolean;
  /** Start the 600 s countdown exactly as the admin verb does. */
  begin: (seconds: number) => void;
}

/**
 * Cadence 60 s. Scans each wall-clock minute since the last pass (a minute a slow tick skipped is still seen, bounded to a
 * day), so the countdown starts once per day at restart time minus 10 minutes.
 */
export function createDailyRestartSubsystem(deps: DailyRestartDeps): Subsystem {
  let last = Math.floor(deps.clock.now() / 60000);
  return {
    name: "daily-restart",
    cadence: 60,
    update: () => {
      const now = Math.floor(deps.clock.now() / 60000);
      const target = dailyRestartMinute(deps.time());
      if (target !== null) {
        const startMinute = (target - DAILY_RESTART_LEAD_MINUTES + 1440) % 1440;
        for (let m = Math.max(last + 1, now - 1440); m <= now; m++) {
          if (wallMinuteOfDay(m * 60000) !== startMinute) continue;
          const t = deps.time().trim();
          if (inCleanupWindow(t, deps.cleanupTime())) {
            log("warn", "daily_restart_skipped", { time: t, cleanup: deps.cleanupTime(), why: "cleanup_window" });
          } else if (deps.pending()) {
            log("info", "daily_restart_skipped", { time: t, why: "restart_pending" });
          } else {
            deps.begin(DAILY_RESTART_LEAD_MINUTES * 60);
            log("info", "daily_restart_scheduled", { time: t, seconds: DAILY_RESTART_LEAD_MINUTES * 60 });
          }
        }
      }
      last = Math.max(last, now);
    },
  };
}

/** Samples in the window: the loop steps once a second, so 300 is five minutes. */
export const TICK_WINDOW_SAMPLES = 300;
const EVAL_EVERY = 10;
// cap: engineering samples before the daily-restart check trusts the load
const MIN_SAMPLES = 60;
// cap: engineering daily-restart settle time
const OK_AFTER_MS = 5 * 60_000;

export interface TickWatchDeps {
  limitMs: () => number;
  players: () => number;
}

/**
 * Rolling p99 of tick duration over the last 5 minutes. `observe` is called once per loop step: it writes one slot of a
 * fixed ring and, every 10th step, sorts a preallocated copy (300 numbers). No allocation per tick.
 */
export class TickWatch {
  private readonly ring = new Float64Array(TICK_WINDOW_SAMPLES);
  private readonly scratch = new Float64Array(TICK_WINDOW_SAMPLES);
  private n = 0;
  private head = 0;
  private sinceEval = 0;
  slow = false;
  private underSince: number | null = null;

  constructor(private readonly deps: TickWatchDeps) {}

  /** The p99 of the samples held (0 when none). */
  p99(): number {
    if (this.n === 0) return 0;
    const s = this.scratch.subarray(0, this.n);
    s.set(this.n < TICK_WINDOW_SAMPLES ? this.ring.subarray(0, this.n) : this.ring);
    s.sort();
    return s[Math.min(this.n - 1, Math.ceil(0.99 * this.n) - 1)];
  }

  observe(stepMs: number, nowMs: number): void {
    this.ring[this.head] = stepMs;
    this.head = (this.head + 1) % TICK_WINDOW_SAMPLES;
    if (this.n < TICK_WINDOW_SAMPLES) this.n++;
    if (++this.sinceEval < EVAL_EVERY) return;
    this.sinceEval = 0;
    const limit = this.deps.limitMs();
    if (limit <= 0) { this.slow = false; this.underSince = null; return; }
    if (this.n < MIN_SAMPLES) return;
    const p99 = this.p99();
    if (p99 > limit) {
      this.underSince = null;
      if (!this.slow) {
        this.slow = true;
        log("warn", "tick_slow", { p99Ms: Math.round(p99), limitMs: limit, players: this.deps.players() });
      }
    } else if (this.slow) {
      this.underSince ??= nowMs;
      if (nowMs - this.underSince >= OK_AFTER_MS) {
        this.slow = false;
        this.underSince = null;
        log("info", "tick_ok", { p99Ms: Math.round(p99), limitMs: limit, players: this.deps.players() });
      }
    }
  }
}
