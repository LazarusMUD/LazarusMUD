import { useEffect, useMemo, useRef, useState } from "react";
import type { TravelSlot } from "../../interface/bars.js";
import type { Travel } from "../../nav/useTravel.js";
import type { TripReach } from "../../interface/tripContext.js";
import { tripAction, tripChoices, type TripPick } from "../../interface/travelSlot.js";

/** Every place a slot can name: the player's own (Save This Place) and the game data's. */
const placesOf = (t: Pick<Travel, "catalog" | "placeEntries">) => [...t.placeEntries, ...(t.catalog?.destinations ?? [])];

/**
 * v15-bar-travel-slots: the Travel window's open state, the entry a Travel slot press or the large map opened it on (its confirmation; null =
 * Travel's lists), and the slots' reach. Split out of CharacterView (audit CA-4).
 *
 * A slot press reads the pack first (automation-inventory-silent) and is decided once its own line is done, so a trip is never judged
 * from an old listing. A link that drops forgets the press: a trip must not start by itself after a reconnect.
 */
export function useTripReach(travel: Travel, link: { linesDone: number; connected: boolean; readPack: () => number }) {
  const [automateOpen, setAutomateOpen] = useState(false);
  const [tripPreview, setTripPreview] = useState<TripPick | null>(null);
  const travelRefForTrip = useRef(travel);
  travelRefForTrip.current = travel;
  const linkRef = useRef(link);
  linkRef.current = link;
  const waiting = useRef<{ slot: TravelSlot; line: number } | null>(null);
  const decide = (slot: TravelSlot) => {
    const t = travelRefForTrip.current;
    if (t.blocked) return;
    const act = tripAction(slot, { destinations: placesOf(t), loops: t.loops, plan: t.plan });
    if ("start" in act) {
      // A running path ends in `start`, once the plan is taken, as for Travel's Start (map-go-leaves-path-running).
      const why = t.start(act.start);
      if (!why) return;
      setTripPreview(act.start.kind === "loop" ? { kind: "loop", entry: act.start.entry } : { kind: "destination", entry: act.start.entry });
    } else setTripPreview("confirm" in act ? act.confirm : null);
    setAutomateOpen(true);
  };
  useEffect(() => {
    const w = waiting.current;
    if (!w) return;
    if (link.connected && link.linesDone < w.line) return;
    waiting.current = null;
    if (link.connected) decide(w.slot);
  }, [link.linesDone, link.connected]); // eslint-disable-line react-hooks/exhaustive-deps
  const tripReach = useMemo<TripReach>(() => ({
    choices: tripChoices(travel.pins, travel.loops.filter((l) => l.source === "generated" || l.source === "recorded"), { destinations: placesOf(travel), loops: travel.loops }),
    press: (slot) => {
      if (travelRefForTrip.current.blocked) return;
      if (!linkRef.current.connected) return decide(slot);
      waiting.current = { slot, line: linkRef.current.readPack() };
    },
    confirm: (pick) => {
      if (travelRefForTrip.current.blocked) return;
      setTripPreview(pick);
      setAutomateOpen(true);
    },
  }), [travel.pins, travel.loops, travel.catalog, travel.placeEntries]); // eslint-disable-line react-hooks/exhaustive-deps
  return { tripReach, automateOpen, setAutomateOpen, tripPreview, setTripPreview };
}
