import type { GameState } from "./game-state.js";

/** How far back the recent rates look; `sessionEvents` keeps this much (stream/matchers.ts). */
// cap: engineering window the rates average over
export const RATE_WINDOW_MS = 15 * 60_000;

/** Below this much play the rates read "—": one early kill would project a silly figure. */
// cap: internal under 60 s of play a rate would be a silly projection
const MIN_SPAN_MS = 60_000;

/**
 * Experience (or gold) per hour over the last {@link RATE_WINDOW_MS}, or since sign-in when that's
 * shorter. Null for the first minute. Kills and coin pickups are the events (`sessionEvents`).
 */
export function recentPerHour(
  state: Pick<GameState, "sessionEvents" | "sessionStartTime">,
  key: "xp" | "gold",
  now: number,
): number | null {
  const span = Math.min(RATE_WINDOW_MS, now - state.sessionStartTime);
  if (span < MIN_SPAN_MS) return null;
  const cutoff = now - span;
  let sum = 0;
  for (const e of state.sessionEvents) if (e.time >= cutoff) sum += e[key] ?? 0;
  return (sum / span) * 3_600_000;
}

/** Minutes as "1h 20m" or "45m"; "99h+" from a hundred hours. */
export function formatEta(min: number): string {
  if (min >= 100 * 60) return "99h+";
  const h = Math.floor(min / 60);
  const m = min % 60;
  return h > 0 ? `${h}h ${m.toString().padStart(2, "0")}m` : `${m}m`;
}

/**
 * Time to the next level at the recent experience rate, as "1h 20m" or "45m". "ready" once the level
 * is earned (it still has to be trained); null with no recent experience or before the first `exp`.
 */
export function timeToLevel(
  state: Pick<GameState, "sessionEvents" | "sessionStartTime" | "xpNeeded" | "xpLevelTotal">,
  now: number,
): string | null {
  if (state.xpLevelTotal <= 0) return null;
  if (state.xpNeeded <= 0) return "ready";
  const rate = recentPerHour(state, "xp", now);
  if (!rate) return null;
  return formatEta(Math.ceil((state.xpNeeded / rate) * 60));
}

/** Most levels the time-to-level card lists (owner s807: "up to, say, 5 max"). */
// cap: owner s807
export const LEVEL_TIMES_MAX = 5;

/** One row of the time-to-level card. */
export interface LevelTime {
  level: number;
  /** Experience still to earn for it; 0 once earned (banked, to train). */
  toGo: number;
  /** "ready" once earned, the time at the recent rate, or null with no rate yet. */
  eta: string | null;
}

/**
 * SYS-platform-beta/vellum-gap-exp-time-to-level (owner s807): the next levels, up to min(levelBank, LEVEL_TIMES_MAX), each with the
 * experience still to earn and the time at the same recent rate as {@link timeToLevel}. `table` is the `? exp` table (level -> its
 * total); a level the table doesn't hold ends the list (the client asks for the table again). Levels past levelBank are left out:
 * the game refuses experience once that many are banked.
 */
export function levelTimes(
  state: Pick<GameState, "sessionEvents" | "sessionStartTime" | "xpTotal" | "level">,
  table: Readonly<Record<number, number>>,
  levelBank: number,
  now: number,
): LevelTime[] {
  const rate = recentPerHour(state, "xp", now);
  const n = Math.min(Math.max(1, levelBank), LEVEL_TIMES_MAX);
  const rows: LevelTime[] = [];
  for (let level = state.level + 1; level <= state.level + n; level++) {
    const total = table[level];
    if (total === undefined) break;
    const toGo = Math.max(0, total - state.xpTotal);
    rows.push({ level, toGo, eta: toGo === 0 ? "ready" : rate ? formatEta(Math.ceil((toGo / rate) * 60)) : null });
  }
  return rows;
}
