import type { RoomGraph } from "@lazarus/automation/model/stream/room-graph";

/**
 * SYS-platform-beta/vellum-map-leaf: the Map leaf's Your Trail, as plain data. What the leaf's map draws is the whole map, the same
 * rule as Original's Map panel (`nav/secrets.ts` roomShownBy; vellum-map-whole, owner s801), laid out by `components/Minimap.tsx`.
 */

/** One stop on Your Trail: the room's name as printed, and the way taken into it (lower case, none for the first). */
export interface TrailStop {
  key: string;
  name: string;
  via: string | null;
}

// cap: budget 12 stops on Your Trail; the trail keeps 40 (nav/trail.ts TRAIL_MAX), the leaf shows the recent end
export const TRAIL_SHOWN = 12;

/**
 * Your Trail: the last rooms entered (`travel.walked`, oldest first), each with the exit that led into it from the one before.
 * A step with no single exit between the two (a teleport, a step back across several rooms) has no `via`.
 */
export function trailStops(walked: readonly string[], graph: Pick<RoomGraph, "rooms"> | null | undefined, max = TRAIL_SHOWN): TrailStop[] {
  const keys = walked.slice(-max);
  return keys.map((key, i) => {
    const room = graph?.rooms.get(key);
    const prev = i > 0 ? graph?.rooms.get(keys[i - 1]) : undefined;
    const ways = prev ? prev.exits.filter((e) => e.destKey === key) : [];
    return { key, name: room?.name ?? key, via: ways.length === 1 ? ways[0].direction.toLowerCase() : null };
  });
}
