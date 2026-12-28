import { useCallback, useEffect, useMemo, useState } from "react";
import { parseServerMessage } from "@lazarus/protocol/serverMessage";

/**
 * SYS-platform-beta/chat-ignore-player: the account's ignore list as the server keeps it. The server does the hiding, so this only
 * shows and changes the list; one hook serves the chat lines' Ignore and the list in Settings, on every interface.
 */
export interface IgnoreApi {
  /** Null until the server has sent the list. */
  names: readonly string[] | null;
  /** Why the last change was refused, as the server says it. */
  error: string | null;
  /** The character is in the game, where the list can be changed. */
  ready: boolean;
  add(name: string): void;
  remove(name: string): void;
  clearError(): void;
}

export const isIgnored = (api: Pick<IgnoreApi, "names">, name: string): boolean =>
  !!api.names?.some((n) => n.toLowerCase() === name.toLowerCase());

export function useIgnore(ws: WebSocket | null, inGame: boolean): IgnoreApi {
  const [names, setNames] = useState<readonly string[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const ready = !!ws && inGame;
  useEffect(() => {
    if (!ws || !inGame) return;
    const onMessage = (event: MessageEvent) => {
      if (typeof event.data !== "string" || !event.data.includes('"ignoreList"')) return;
      try {
        const msg = parseServerMessage(event.data);
        if (msg?.type !== "ignoreList") return;
        setNames(msg.names);
        setError(msg.error ?? null);
      } catch { /* not for us */ }
    };
    ws.addEventListener("message", onMessage);
    if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ type: "ignore", action: "list" }));
    return () => ws.removeEventListener("message", onMessage);
  }, [ws, inGame]);
  const change = useCallback((action: "add" | "remove", name: string) => {
    setError(null);
    if (ready && ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ type: "ignore", action, name }));
  }, [ws, ready]);
  const add = useCallback((name: string) => change("add", name), [change]);
  const remove = useCallback((name: string) => change("remove", name), [change]);
  const clearError = useCallback(() => setError(null), []);
  return useMemo(() => ({ names, error, ready, add, remove, clearError }), [names, error, ready, add, remove, clearError]);
}
