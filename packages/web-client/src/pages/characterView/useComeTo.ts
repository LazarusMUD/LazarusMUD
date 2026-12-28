import { useEffect, useRef, useState } from "react";
import { NO_SAFE_WAY, type Travel } from "../../nav/useTravel.js";
import { reachReason } from "../../companions/companions.js";

/**
 * Come to Me (companions §3.3): a destination run to the primary's room, planned again whenever that room changes. A refusal
 * (a gate, a key, a level) is shown on the card and raised as an alert by the shell. The order ends when the shell drops it.
 * Split out of CharacterView (audit CA-4). `coming`: this order's run is the one going.
 */
export function useComeTo(comeTo: { roomId: string | null; name: string } | null, travel: Travel, connected: boolean, graphReady: boolean) {
  const [cantReach, setCantReach] = useState<string | null>(null);
  const comingRef = useRef(false);
  const travelRef = useRef(travel);
  travelRef.current = travel;
  const comeRoom = comeTo?.roomId ?? null;
  const comeName = comeTo?.name ?? null;
  useEffect(() => {
    const t = travelRef.current;
    if (comeName === null) {
      if (comingRef.current && t.status?.running) t.stop("Stopped.");
      comingRef.current = false;
      setCantReach(null);
      return;
    }
    if (!connected || !graphReady) return;
    if (comeRoom === null) return setCantReach("your room is unknown");
    const plan = t.plan({ kind: "destination", entry: { id: "come-to", name: comeName, area: "", kind: "other", rooms: [comeRoom] } });
    if (typeof plan === "string" || plan.noSafeWay) {
      if (comingRef.current && t.status?.running) t.stop("Stopped.");
      comingRef.current = false;
      return setCantReach(reachReason(typeof plan === "string" ? plan : NO_SAFE_WAY));
    }
    const refused = t.start(plan, { remember: false });
    comingRef.current = refused === null;
    setCantReach(refused ? reachReason(refused) : null);
  }, [comeRoom, comeName, connected, graphReady]);
  return { cantReach, comeName, coming: comingRef.current };
}
