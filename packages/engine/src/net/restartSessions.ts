/**
 * SYS-platform-beta/load-telemetry-session-split (side F77): a planned restart does not split a person's play session in
 * the load telemetry. The old engine writes when each person's session began (stop(), a 1012 restart only) beside the
 * party snapshot; the next engine reads it once at boot, and a character resuming within the window carries that start, so
 * its one session ends once, with its whole length. A person not back within the window ended their session at the
 * restart: it is counted then, with the length it had. Host bookkeeping only (ADR-0021): nothing a player sees.
 * The no-identity rule (ADR-0030 d8) holds: the player ids live in the engine's own server_settings for at most the
 * window, as the party snapshot's do; telemetry.db still gets only a length band and minutes.
 */
import { snapshotExpired } from "./restartParties.js";

/** server_settings key of the snapshot; written by stop(), read and deleted at the next boot. */
export const RESTART_SESSIONS_KEY = "restart.sessionStarts";
/** As the party window (restartParties.ts, owner s506): one minute from the new engine's start. Ticks are 1 s. */
export const RESTART_SESSION_WINDOW_TICKS = 60;
/** A snapshot older than this at boot is dropped (as RESTART_PARTIES_MAX_AGE_MS: past the edge's longest hold, from `heldFrom`). */
// cap: abuse stale restart snapshot dropped, as the parties one
export const RESTART_SESSIONS_MAX_AGE_MS = 5 * 60_000;

export interface SessionStartSnapshot {
  /** When the old engine stopped (its sessions' lengths, if not resumed, end here). */
  at: number;
  /** The last gated stop that handed it on (restartParties.ts handOnSnapshot); the age counts from here when set. */
  heldFrom?: number;
  /** [player id, session start ms]. */
  starts: [number, number][];
}

export function parseSessionStarts(raw: string | undefined, now: number): SessionStartSnapshot | null {
  if (!raw) return null;
  try {
    const snap = JSON.parse(raw) as SessionStartSnapshot;
    if (typeof snap.at !== "number" || !Array.isArray(snap.starts)) return null;
    if (snapshotExpired(snap.at, snap.heldFrom, now, RESTART_SESSIONS_MAX_AGE_MS)) return null;
    const starts = snap.starts.filter((e) => Array.isArray(e) && typeof e[0] === "number" && typeof e[1] === "number" && e[1] > 0 && e[1] <= snap.at);
    return starts.length > 0 ? { at: snap.at, starts } : null;
  } catch {
    return null;
  }
}

/** The next engine's side: hands a resuming character its start once; at the window's end the rest are counted as ended. */
export class KeptSessionStarts {
  private readonly kept = new Map<number, number>();
  private readonly at: number;
  private ticksLeft: number;

  constructor(snap: SessionStartSnapshot, private readonly ended: (ms: number) => void, windowTicks = RESTART_SESSION_WINDOW_TICKS) {
    for (const [id, start] of snap.starts) this.kept.set(id, start);
    this.at = snap.at;
    this.ticksLeft = windowTicks;
  }

  get open(): boolean {
    return this.ticksLeft > 0;
  }

  /** The kept start of `playerId`'s session, once (0 when none or the window has closed). */
  take(playerId: number): number {
    const start = this.open ? this.kept.get(playerId) ?? 0 : 0;
    this.kept.delete(playerId);
    return start;
  }

  /** One tick. When the window closes, each session not resumed ended at the restart: counted with its length then. */
  tick(): void {
    if (!this.open || --this.ticksLeft > 0) return;
    for (const start of this.kept.values()) this.ended(this.at - start);
    this.kept.clear();
  }
}
