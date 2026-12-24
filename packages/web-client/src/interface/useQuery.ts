import { useEffect, useRef } from "react";
import { sendQuery, type QueryWhat } from "../stream/query.js";

/**
 * SYS-platform-beta/client-data-silent: while a screen or leaf is open, asks the engine for its frame silently (stream/query.ts):
 * once as it opens (a Vellum leaf: once per socket), and again only when `fresh` changes (the room, the pack, the level: whatever can change what it shows). Never
 * on a timer, never per tick. Waits for the socket if it isn't open yet. `fresh` null: not wanted yet, nothing is asked.
 */
export function useQuery(ws: WebSocket | null, what: QueryWhat, fresh: string | null = "", scope: "opening" | "socket" = "opening"): void {
  // "opening": every opening of a screen asks once (u37: one query per opening). "socket": a Vellum leaf asks once per socket, so
  // flipping tabs away and back with nothing changed asks nothing more (vellumLeaves). A shop's stock moves while you're away
  // (other players buy and sell), so a shop always asks per opening.
  const mount = useRef(scope === "opening" || what === "shop" ? ++mounts : 0).current;
  useEffect(() => {
    const key = `${mount}|${fresh}`;
    if (!ws || fresh === null || !needsAsk(ws, what, key)) return;
    if (sendQuery(ws, what)) markAsked(ws, what, key);
  }, [ws, what, fresh, mount, ws?.readyState]);
}

/**
 * What each socket was last asked, kept outside the component so a remount can see it. A new socket (reconnect) starts empty.
 */
let mounts = 0;
const asked = new WeakMap<object, Map<QueryWhat, string>>();
export const needsAsk = (ws: object, what: QueryWhat, fresh: string): boolean => asked.get(ws)?.get(what) !== fresh;
export function markAsked(ws: object, what: QueryWhat, fresh: string): void {
  let m = asked.get(ws);
  if (!m) asked.set(ws, (m = new Map()));
  m.set(what, fresh);
}

/** What can change the Stat Sheet while it is open, besides the figures the prompt already shows: the level and the pack. */
export const sheetFresh = (s: { level?: number | null; pack: { wealth: number; items: readonly { name: string; slot: string | null }[] } | null }): string =>
  `${s.level ?? ""}|${s.pack ? s.pack.items.map((i) => `${i.name}:${i.slot ?? ""}`).join(",") : ""}`;

/**
 * What can change the shop's list while it is open: the room, and the pack (a buy or a sell). The pack counts every copy, so a
 * second copy bought for nothing (no coin moves, no new row) still asks again (lazarus-buy-sell-parity).
 */
export const shopFresh = (s: { currentRoomId: string | null; pack: { wealth: number; items: readonly { name: string; count?: number }[] } | null }): string =>
  `${s.currentRoomId ?? ""}|${s.pack ? `${s.pack.wealth}:${s.pack.items.reduce((n, i) => n + (i.count ?? 1), 0)}` : ""}`;
