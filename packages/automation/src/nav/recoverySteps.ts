/**
 * SYS-platform-beta/client-runner-pure-modules slice 5: the recovery phase's placement (where a needed rest is taken: walk on
 * with a back-off, move off when struck, back off to the last empty room, here, or not now), the hurting-room check before a
 * rest or a wait, and the timed wait, as pure functions over a plain input. `TravelRunner` keeps the combat layer, the route
 * and the counters and carries the step out (walk, flee, retreat, recover, stop).
 */
import { may, type Tier } from "../automation/stepOrder.js";

/** After a timed exit's period: the relock kick runs on the engine's tick, so a tick and a bit more (ms). */
// cap: internal the engine tick plus a bit
export const TIMED_SLACK_MS = 2000;

/** Back-offs to a room the spell can't reach before the run stops (s257, Silver River). */
// cap: safety at most 5 harm retreats
export const MAX_HARM_RETREATS = 5;

export interface RestPlaceIn {
  /** Something hostile here. */
  foe: boolean;
  /** On the back-off leg. */
  retreating: boolean;
  /** The back-off route has steps left. */
  routeLeft: boolean;
  tier: Tier;
  /** Struck in this room. */
  attacked: boolean;
  fightBack: boolean;
  /** Too many here to fight (`crowd`). */
  crowd: boolean;
  lastEmpty: string | null;
  room: string;
}

export type RestPlace =
  /** A back-off under way never stops to rest beside something hostile: walk on to the room it chose. */
  | "walkOn"
  /** Struck while it would rest and not fighting back: move off until a room has nothing hostile in it. */
  | "flee"
  /** D7: back off to the last room seen empty (`retreat`); with no way there, not now. */
  | "backOff"
  /** Rest here (after the hurting-room check). */
  | "here"
  | "notNow";

/**
 * Where a needed rest is taken (SYS-platform-beta/travel-fight-back-on-miss; D7). The light hold (tier 2, owner s650 "hold,
 * never move") never walks or backs off: too dark to see, the rest is taken here.
 */
export function restPlace(i: RestPlaceIn): RestPlace {
  const retreatOk = may(i.tier, "retreat");
  if (i.foe && i.retreating && i.routeLeft && retreatOk) return "walkOn";
  if (i.foe && i.attacked && (!i.fightBack || i.crowd)) return "flee";
  const elsewhere = !!i.lastEmpty && i.lastEmpty !== i.room;
  // A failed back-off falls to "not now": `retreatOk` means tier 2 is out, so the rest-here test below can't pass.
  if (i.foe && !i.retreating && retreatOk && elsewhere) return "backOff";
  if (!i.foe || i.retreating || !elsewhere || i.tier === 2) return "here";
  return "notNow";
}

/** The stop when no room the spell can't reach is in reach. The notes never name the spell (ADR-0021: never reveal). */
export function harmStopWhy(doing: "rest" | "wait"): string {
  return `Stopped: this room hurts you, and no safe room to ${doing} in is in reach.`;
}

/**
 * Resting where the room's spell hurts can kill (s257): "safe" = walk to the nearest room it can't (`retreatToSafe`; with no
 * way there, stop), "stop" = too many back-offs already, null = the room doesn't hurt.
 */
export function restHarm(harm: boolean, retreats: number): "safe" | "stop" | null {
  if (!harm) return null;
  return retreats >= MAX_HARM_RETREATS ? "stop" : "safe";
}

export interface TimedWaitIn {
  name: string;
  /** ms to the exit's open time. */
  left: number;
  /** The room hurts and the run isn't backing off. */
  harm: boolean;
}

export type TimedWait =
  /** The time is up: drop the wait and plan again. */
  | { kind: "over" }
  /** Not where the room hurts (1:288 is the Silver River): wait in the nearest room that doesn't (`retreatToSafe`, else stop). */
  | { kind: "safe" }
  | { kind: "wait"; note: string };

/** A timed exit not open yet: wait here, move off a hurting room first, or (time up) plan again. */
export function timedWaitStep(i: TimedWaitIn): TimedWait {
  if (i.left <= 0) return { kind: "over" };
  if (i.harm) return { kind: "safe" };
  const min = Math.max(1, Math.ceil((i.left - TIMED_SLACK_MS) / 60_000));
  return { kind: "wait", note: `waiting for ${i.name} to open (${min} min at most)` };
}
