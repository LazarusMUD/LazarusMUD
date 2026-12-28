import type { GameState } from "../model/stream/game-state.js";
import { givenName } from "../model/party.js";

/**
 * The "This Loop" window (`SYS-platform-beta/loop-stats-per-loop`, owner s606): the session's experience and wealth tallies
 * as they stood when a loop was started, so the Session panel can show what that loop alone earned beside the whole sitting.
 * A new loop (Start Loop, or a different loop) opens a fresh window; Stop then Resume, autopilot taking over, a reload pick-up
 * and a reconnect leave it alone; the Reset button opens one by hand. Client only: it reads the tallies the client already keeps.
 */
export interface LoopWindow {
  /** When it opened (the game clock, as `GameState.sessionStartTime`). */
  at: number;
  /** `GameState.sessionXp` and `sessionGoldGain` at that moment. */
  xp: number;
  gold: number;
}

type Tally = Pick<GameState, "sessionXp" | "sessionGoldGain" | "sessionStartTime">;

/** A window opening now. */
export function openWindow(state: Pick<GameState, "sessionXp" | "sessionGoldGain">, now: number): LoopWindow {
  return { at: now, xp: state.sessionXp, gold: state.sessionGoldGain };
}

/**
 * The tallies of the window as a session-shaped slice, ready for the Session panel's own formatters. With no window (a page
 * reload picked the run back up, so the loop's start is gone) or one a reset session has left behind, the window is the whole
 * session, which is what the loop has had so far. Wealth can fall below the window's start (coins from before it shared with the
 * party): that is no gain, not a stale window.
 */
export function windowTally(w: LoopWindow | null, state: Tally): Tally {
  if (!w || w.at < state.sessionStartTime || w.xp > state.sessionXp) return state;
  return { sessionXp: state.sessionXp - w.xp, sessionGoldGain: Math.max(0, state.sessionGoldGain - w.gold), sessionStartTime: w.at };
}

/** What happened to the loop: a player's Start Loop, Resume after a Stop, a reload picking the run back up, the Reset button, or a trip to a place. */
export type LoopEvent = "start" | "resume" | "pickup" | "reset" | "destination";

/**
 * The window after an event. Only a start (a loop from the list, or another loop) and Reset open a fresh one; Resume, a
 * reload's pick-up and a trip to a place leave it as it is.
 */
export function nextWindow(current: LoopWindow | null, event: LoopEvent, state: Pick<GameState, "sessionXp" | "sessionGoldGain">, now: number): LoopWindow | null {
  return event === "start" || event === "reset" ? openWindow(state, now) : current;
}

/**
 * SYS-platform-beta/loop-stats-party-follows-leader (owner s606: party members reset too when their leader starts a new loop): the
 * leader's last `loop` party signal (`GameState.loopStarts`, ADR-0032) when this character follows it and it is newer than
 * `seen`, else null. The member then opens a fresh window. A member on telnet or another client is not reached.
 */
export function leaderLoopStart(state: Pick<GameState, "party" | "loopStarts">, seen: number | null): number | null {
  const following = state.party?.following;
  if (!following) return null;
  const at = state.loopStarts[givenName(following).toLowerCase()];
  return at !== undefined && (seen === null || at > seen) ? at : null;
}

/**
 * SYS-platform-beta/loop-stats-path-runs: a recorded Path the player runs laps like a loop, so it moves the window the same way.
 * Running a Path (Run on a saved path) is a start: a fresh window, and a leader's party hears it as a new loop. Resume on a
 * stopped Path keeps the window, as Resume on a trip does.
 */
export function pathLoopEvent(how: "run" | "resume"): LoopEvent {
  return how === "run" ? "start" : "resume";
}

/** The leader's `loop` signal goes out only for a new loop the player starts while leading a party (not Resume, not a pick-up). */
export function tellsLoopStart(event: LoopEvent, party: GameState["party"]): boolean {
  return event === "start" && !!party && party.following === null && party.members.some((m) => !m.invited);
}
