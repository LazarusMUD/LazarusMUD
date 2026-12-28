import type { DownWait } from "./droppedMembers.js";

/**
 * SYS-platform-beta/long-wait-hung-up-inactive (owner s855): a party waiting for a knocked-out member, with nobody to heal them,
 * can wait past the game's inactivity sign-out. Each waiting client says so a few minutes ahead; a line the player sends keeps
 * the character in. The client never sends that line by itself: a player who has left is signed out as the game does it.
 *
 * The server sweeps every INACTIVE seconds and signs out who sent nothing since the sweep before, so the sign-out comes one to two
 * INACTIVE after the last line. The client can't see when the sweeps fall, so it counts to the earliest and names no time.
 */
// cap: engineering the alert's lead on the earliest sign-out: time to come back to the screen
export const INACTIVE_LEAD_S = 180;

/** Seconds without a line before the alert: the lead before INACTIVE, or two thirds of an INACTIVE too short for that lead. */
export function inactiveAlertAfter(inactiveSeconds: number): number {
  return Math.max(inactiveSeconds - INACTIVE_LEAD_S, (inactiveSeconds * 2) / 3);
}

/** The wait to alert about now, or null. `inactiveSeconds` absent (an older engine) = the limit isn't known, so none. */
export function inactiveAlert(wait: DownWait | null, lastLineAt: number, now: number, inactiveSeconds: number | undefined): DownWait | null {
  return wait && inactiveSeconds !== undefined && now - lastLineAt >= inactiveAlertAfter(inactiveSeconds) * 1000 ? wait : null;
}
