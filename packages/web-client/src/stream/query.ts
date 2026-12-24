/**
 * SYS-platform-beta/client-data-silent (owner s772: "they should do it silently ... it should look like a game that's not pulling
 * all its data via manual terminal commands"). A screen or leaf that needs what `st`, `list`, `spells`/`powers` or `bankbook`
 * shows asks the engine for that frame (`query`): no command runs, nothing prints in the terminal, the game state is untouched.
 * The answer arrives as the same frame the typed command sends, so the stream reads it the same way.
 */
import type { ClientMessage } from "@lazarus/protocol/messages";

export type QueryWhat = Exclude<Extract<ClientMessage, { type: "query" }>["what"], "itemDesc" | "room" | "wound">;

/** Sends one `query` on an open socket; false when the socket isn't open (the caller asks again when it is). */
export function sendQuery(ws: WebSocket | null, what: QueryWhat): boolean {
  if (!ws || ws.readyState !== WebSocket.OPEN) return false;
  const msg: ClientMessage = { type: "query", what };
  ws.send(JSON.stringify(msg));
  return true;
}

/**
 * SYS-platform-beta/vellum-item-description-popover: asks what `look <item>` would print for an item on the player's `i` list
 * ("pack") or this room's `list` ("shop"), silently; the answer is one `itemDesc` frame (interface/ItemCard.tsx reads it).
 */
export function sendItemDescQuery(ws: WebSocket | null, from: "pack" | "shop", name: string): boolean {
  if (!ws || ws.readyState !== WebSocket.OPEN) return false;
  const msg: ClientMessage = { type: "query", what: "itemDesc", from, name };
  ws.send(JSON.stringify(msg));
  return true;
}
