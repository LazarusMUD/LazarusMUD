/**
 * SYS-platform-beta/travel-step-back (owner s607). The trail: the rooms the character actually entered, oldest first, as the
 * client saw them arrive. Step Back goes to the room before the current one on this trail, not the reverse of the last
 * direction: exits aren't always symmetric (a one-way drop has no way back up).
 *
 * A Step Back run goes back one room per press. The rooms it passes through on the way are not entries on the trail, and
 * arriving takes the room it left off the end, so the next press goes one room further back.
 */

import type { Destination } from "./destinations.js";

/** The most rooms kept; a press goes back one room, so a long tail is never reached. */
// cap: budget 40 rooms of trail kept; the game remembers 20 (NTRAIL) and a press goes back one room
export const TRAIL_MAX = 40;

export interface Trail {
  /** Rooms entered, oldest first; the last is where the character is. */
  rooms: readonly string[];
  /** A Step Back run under way: the room it goes to, and the trail as it will stand once it arrives. */
  back: { target: string; base: readonly string[] } | null;
}

/** The refusal when the character hasn't left the room it entered the game in: what happened, then what to do. */
export const NO_TRAIL = "There is no earlier room to step back to. Move first, then try again.";
/** The refusal when the pathfinder has no way to the previous room; `name` is that room. The pathfinder's own reason follows it. */
export const noWayBack = (name: string): string => `There is no known way back to ${name}.`;

export const EMPTY_TRAIL: Trail = { rooms: [], back: null };

const cap = (rooms: readonly string[]): readonly string[] => (rooms.length > TRAIL_MAX ? rooms.slice(rooms.length - TRAIL_MAX) : rooms);

/** The character is in `room` now. */
export function enterRoom(t: Trail, room: string): Trail {
  if (t.back) return room === t.back.target ? { rooms: t.back.base, back: null } : t;
  if (t.rooms[t.rooms.length - 1] === room) return t;
  return { rooms: cap([...t.rooms, room]), back: null };
}

/** The room Step Back goes to, or null when the trail holds only the room the character is in. */
export function previousRoom(t: Trail): string | null {
  return t.rooms.length >= 2 ? t.rooms[t.rooms.length - 2] : null;
}

/**
 * The trip a Step Back press starts. `leaveNow` (SYS-platform-beta/step-back-in-fight, owner 2026-12-15 "don't wait"): the runner sends
 * the move out of this room at once, with no fight, heal, rest, pickup or party hold first.
 */
export function stepBackEntry(room: string, name: string): Destination {
  return { id: "step-back", name: `Back to ${name}`, area: "", kind: "other", rooms: [room], leaveNow: true };
}

/** A Step Back run to the previous room starts. */
export function beginBack(t: Trail): Trail {
  const target = previousRoom(t);
  if (target === null) return t;
  return { rooms: t.rooms, back: { target, base: t.rooms.slice(0, -1) } };
}

/**
 * The Step Back run ended. Arrived: the trail already ended at the target. Not arrived (stopped, or a way blocked): the trail
 * is the rooms before the target, then the room the character is in, so the next press still goes to the target.
 */
export function endBack(t: Trail, room: string | null): Trail {
  if (!t.back) return t;
  if (room === null || room === t.back.target) return { rooms: t.back.base, back: null };
  return { rooms: cap([...t.back.base, room]), back: null };
}

/**
 * SYS-platform-beta/travel-step-back-in-flight: Step Back pressed while a run's move is still on its way. Planning from the
 * room the map still shows would type a first step from the wrong room (it runs after the move lands), and the trail's
 * "previous room" would skip the room just left. So the press waits: `from` is the room the move left (null: any room will do,
 * the wait timed out), and `backWaitDone` says when the move has landed and the trail has taken the new room.
 */
export interface BackWait {
  from: string | null;
  /** A move the player typed is the one in flight: its line number, so a refusal (the line done, no new room) ends the wait. */
  line?: number;
}

/** How long a Step Back waits for an in-flight move to land before planning from where the character stands (ms). */
// cap: safety wait for a step back to land
export const BACK_WAIT_MS = 4000;

/** Whether the move has landed: the character is in a room other than `from`, and the trail already ends there. */
export function backWaitDone(w: BackWait, here: string | null, t: Trail, linesDone = 0): boolean {
  if (!here || t.rooms[t.rooms.length - 1] !== here) return false;
  // SYS-platform-beta/travel-step-back-typed-move-in-flight: a typed move the game has finished without a new room was refused.
  if (w.line !== undefined && linesDone >= w.line) return true;
  return w.from === null || here !== w.from;
}

/**
 * A move the player typed and the game has not finished: `from` is the room it left. Null when the line is done (it landed or
 * was refused) or the character is no longer in `from`.
 */
export function typedMoveInFlight(typed: { from: string | null; line: number } | null, here: string | null, linesDone: number): BackWait | null {
  if (!typed || typed.from === null || typed.from !== here || linesDone >= typed.line) return null;
  return { from: typed.from, line: typed.line };
}

/**
 * SYS-platform-beta/map-trail-heading (owner s627): the map's trail. Every room entered, typed move or run, Step Back's runs
 * included, unlike `Trail` above (which holds a Step Back run's way back off its list). Oldest first; the last is where the
 * character is. Six rooms are the five steps the map marks.
 */
// cap: budget 6 walked rooms drawn on the minimap, the display length of the trail
export const WALKED_MAX = 6;

/** The character is in `room` now: appended unless it is the room already last. */
export function walkedTo(walked: readonly string[], room: string): readonly string[] {
  if (walked[walked.length - 1] === room) return walked;
  const next = [...walked, room];
  return next.length > WALKED_MAX ? next.slice(next.length - WALKED_MAX) : next;
}
