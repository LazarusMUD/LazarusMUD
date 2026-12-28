import type { Destination } from "@lazarus/automation/nav/destinations";
import type { LoopEntry } from "@lazarus/automation/nav/loops";
import type { RecentPick } from "@lazarus/automation/nav/overlay";
import type { TravelPlan } from "../nav/useTravel.js";
import type { TravelSlot } from "./bars.js";

/**
 * SYS-platform-beta/v15-bar-travel-slots (AB3 Travel, plan `mmud/docs/ideas/ui-v15-talk.md`): what a press of a Travel slot
 * does. The slot never dims (row text): a press always does something the player sees.
 *
 * - The place or loop plans from here with no choice to make: the trip starts at once, under the player's Travel settings,
 *   as Travel's Start does (the run's status line shows it and its Stop).
 * - The plan needs the player's choice (a one-way drop or fall, a jump, a dark room, a fetch with no way out, no way that misses the deadly rooms) or can't be
 *   made (no map yet, no route): Travel opens on that entry's confirmation, which shows the choice or the reason. A bar press
 *   never makes a choice the confirmation asks for.
 * - The entry is gone (a deleted loop) or Travel's lists aren't loaded: Travel opens on its lists.
 */
export type TripPick = { kind: "destination"; entry: Destination } | { kind: "loop"; entry: LoopEntry };
export type TripAction = { start: TravelPlan } | { confirm: TripPick } | { open: true };

/** What the decision reads from Travel (`useTravel`). */
export interface TripFacts {
  destinations: readonly Destination[];
  loops: readonly LoopEntry[];
  plan(pick: TripPick): TravelPlan | string;
}

/** The entry a slot names, if Travel still has it. */
export function tripPick(slot: Pick<TravelSlot, "trip" | "id">, facts: Pick<TripFacts, "destinations" | "loops">): TripPick | null {
  if (slot.trip === "destination") {
    const entry = facts.destinations.find((d) => d.id === slot.id);
    return entry ? { kind: "destination", entry } : null;
  }
  const entry = facts.loops.find((l) => l.id === slot.id);
  return entry ? { kind: "loop", entry } : null;
}

/** A plan the confirmation would ask about before it starts (TravelOverlay Confirm's banners and choice buttons). */
export function needsChoice(p: TravelPlan): boolean {
  return !!(p.noSafeWay || asksOnTheWay(p));
}

/** The choices only Travel's confirmation shows. The large map asks about deadly rooms itself (`MapOverlay.tsx` MapPick). */
export function asksOnTheWay(p: TravelPlan): boolean {
  return !!(p.oneWay || p.jump || p.cast || p.dark || p.fetch?.some((f) => f.noWayOut));
}

/** A room tapped on the large map as a one-room destination. It is in no list, so Recent Trips never keeps it (`isMapRoom`). */
export const mapRoomDestination = (key: string, name: string): Destination => ({ id: `map:${key}`, name, area: "", kind: "other", rooms: [key] });
export const isMapRoom = (entry: { id: string }) => entry.id.startsWith("map:");

export function tripAction(slot: TravelSlot, facts: TripFacts): TripAction {
  const pick = tripPick(slot, facts);
  if (!pick) return { open: true };
  const plan = facts.plan(pick);
  if (typeof plan === "string" || needsChoice(plan)) return { confirm: pick };
  return { start: plan };
}

/** The entries a Travel slot's form offers: the character's pins (in pin order), then saved loops not pinned. */
export interface TripChoice { trip: "destination" | "loop"; id: string; name: string }
export function tripChoices(pins: readonly RecentPick[], saved: readonly LoopEntry[], facts: Pick<TripFacts, "destinations" | "loops">): TripChoice[] {
  const out: TripChoice[] = [];
  const seen = new Set<string>();
  const add = (trip: TripChoice["trip"], id: string, name: string) => {
    const key = `${trip}:${id}`;
    if (seen.has(key)) return;
    seen.add(key);
    out.push({ trip, id, name });
  };
  for (const p of pins) {
    const pick = tripPick({ trip: p.kind, id: p.id }, facts);
    if (pick) add(p.kind, p.id, pick.entry.name);
  }
  for (const l of saved) add("loop", l.id, l.name);
  return out;
}
