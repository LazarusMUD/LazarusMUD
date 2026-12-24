import { useCallback, useRef, type RefObject } from "react";
import { unaskedMonsters, type DropsQuery } from "@lazarus/automation/nav/drops";
import type { DeathsQuery } from "@lazarus/automation/model/deaths/deaths";

/** The view's asks of the engine for client panels (drops, deaths). Split out of CharacterView (audit CA-4). */
export function useEngineQueries(wsRef: RefObject<WebSocket | null>) {
  /** Asks the engine for the drops of the loop list's monsters (LOOPDROPS data); each name once per connection. */
  const droppedAsked = useRef<{ ws: WebSocket | null; names: Set<string> }>({ ws: null, names: new Set() });
  const queryDrops = useCallback((monsters: readonly string[]) => {
    const ws = wsRef.current;
    if (!ws || ws.readyState !== WebSocket.OPEN) return;
    if (droppedAsked.current.ws !== ws) droppedAsked.current = { ws, names: new Set() };
    const fresh = unaskedMonsters(monsters, droppedAsked.current.names);
    if (fresh.length) ws.send(JSON.stringify({ type: "dropsQuery", monsters: fresh } satisfies DropsQuery));
  }, [wsRef]);

  /** Asks the engine for this character's deaths (SYS-platform-beta/death-history): each time the Deaths section is opened. */
  const queryDeaths = useCallback(() => {
    const ws = wsRef.current;
    if (ws && ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ type: "deathsQuery" } satisfies DeathsQuery));
  }, [wsRef]);
  return { queryDrops, queryDeaths };
}
