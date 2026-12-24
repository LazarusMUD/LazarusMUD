/**
 * The engine's `visited` push (SYS-platform-beta/visited-rooms-tracking; wire form `VisitedMessage`, engine
 * `net/protocol.ts`): the full set once per socket, `{ map: base64 }` with bit `r` of a map's bytes for room `r`, then `add`
 * pairs. Kept as `map:room` keys (the room graph's `roomKey`).
 */
import { roomKey } from "@lazarus/automation/model/stream/room-graph";

function decodeBase64(b64: string): Uint8Array {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

/** The set after `msg`, or null when the message is malformed or adds nothing new. */
export function applyVisited(prev: ReadonlySet<string>, msg: Record<string, unknown>): ReadonlySet<string> | null {
  if (msg.full === true && msg.maps && typeof msg.maps === "object") {
    const next = new Set<string>();
    for (const [key, b64] of Object.entries(msg.maps as Record<string, unknown>)) {
      const map = Number(key);
      if (!Number.isInteger(map) || typeof b64 !== "string") continue;
      let bytes: Uint8Array;
      try {
        bytes = decodeBase64(b64);
      } catch {
        continue;
      }
      for (let i = 0; i < bytes.length; i++) {
        const v = bytes[i];
        if (!v) continue;
        for (let b = 0; b < 8; b++) if (v & (1 << b)) next.add(roomKey(map, i * 8 + b));
      }
    }
    return next;
  }
  if (msg.full === false && Array.isArray(msg.add)) {
    const fresh = (msg.add as unknown[])
      .filter((p): p is [number, number] => Array.isArray(p) && Number.isInteger(p[0]) && Number.isInteger(p[1]))
      .map(([m, r]) => roomKey(m, r))
      .filter((k) => !prev.has(k));
    if (!fresh.length) return null;
    const next = new Set(prev);
    for (const k of fresh) next.add(k);
    return next;
  }
  return null;
}
