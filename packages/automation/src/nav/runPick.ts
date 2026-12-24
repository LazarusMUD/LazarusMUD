/**
 * SYS-platform-beta/client-runner-pure-modules slice 13: the pick glue of web-client `useTravel` start and resume (the one-way
 * choice a plan carries, the This Loop window event, the recent list and last loop, why a resume can't go) as pure functions
 * beside `planTrip.ts`. The hook keeps the refs, the runner launch, the offline record and the storage write.
 */
import type { RecentPick } from "./overlay.js";
import type { OneWayChoice } from "./routeJumps.js";

/** A plan whose only way buys gear (`PlanBuy.gear`) runs as the one-way "gear" choice, so re-plans keep the buy. */
export function startOneWay(i: { oneWay?: OneWayChoice; planned: boolean; gearBuy: boolean }): OneWayChoice | undefined {
  if (!i.oneWay && i.planned && i.gearBuy) return "gear";
  return i.oneWay;
}

/**
 * The This Loop window's event for a start: a loop the player starts (the list, or another loop) opens a fresh window; a
 * reload's pick-up (`remember: false`) does not; a destination is its own event.
 */
export function loopEvent(i: { kind: "destination" | "loop"; remember: boolean }): "destination" | "start" | "pickup" {
  if (i.kind !== "loop") return "destination";
  return i.remember ? "start" : "pickup";
}

export interface Remembered {
  recent: RecentPick[];
  lastLoop?: Record<string, string>;
}

/**
 * A remembered start: the pick goes first in the recent list (once, at most `max`), and a loop becomes this character's last
 * loop (`who`, the lower-cased name; none without a name).
 */
export function rememberPick(stored: Remembered, pick: RecentPick, who: string, max: number): Remembered {
  const recent = [pick, ...stored.recent.filter((r) => !(r.kind === pick.kind && r.id === pick.id))].slice(0, max);
  const lastLoop = pick.kind === "loop" && who ? { ...stored.lastLoop, [who]: pick.id } : stored.lastLoop;
  return { recent, ...(lastLoop ? { lastLoop } : {}) };
}

export const NO_MAP = "The map isn't loaded.";
export const NO_STOPPED_RUN = "There's no stopped run to resume.";

/** Why a resume can't go, or null: a block first, then the map, then a stopped run to pick up (one kept, one not running). */
export function resumeRefusal(i: { blocked: string | null; map: boolean; kept: boolean; was: { running: boolean } | undefined }): string | null {
  if (i.blocked) return i.blocked;
  if (!i.map) return NO_MAP;
  if (!i.kept || !i.was || i.was.running) return NO_STOPPED_RUN;
  return null;
}
