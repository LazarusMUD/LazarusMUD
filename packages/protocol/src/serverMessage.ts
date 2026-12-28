/**
 * SYS-platform-beta/server-message-unchecked-cast (audit s776 CA-20): the one place a client turns a server frame into a
 * `ServerMessage`. A frame is a message when it is a JSON object whose `type` is a string; anything else (a non-object, an
 * object with no `type`) is not one, so no handler meets a frame it would throw on. The fields themselves stay the server's
 * contract (the engine builds every frame from this union), so they are not re-checked here: this guards the shape a
 * `switch (msg.type)` needs, nothing more.
 */
import type { ReceivedServerMessage, ServerMessage } from "./messages.js";

/**
 * A list of server message types, for a surface's "types this switch leaves alone": a name that is not a type (a typo, a
 * retired type) fails the typecheck, so the list cannot go stale.
 */
export type MessageTypes<T extends ServerMessage["type"]> = T;

/** True when `value` has the shape every server frame has: an object with a string `type`. */
export function isServerMessage(value: unknown): value is ReceivedServerMessage {
  return typeof value === "object" && value !== null && !Array.isArray(value) && typeof (value as { type?: unknown }).type === "string";
}

/** A frame's text as a server message, or null when it is not JSON or not a message. */
export function parseServerMessage(raw: string): ReceivedServerMessage | null {
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    return null;
  }
  return isServerMessage(value) ? value : null;
}
