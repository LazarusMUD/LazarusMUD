import type { ServerMessage } from "@lazarus/protocol/messages";

export type ServerReply = ServerMessage | null;

/**
 * What one server message means for the sign-in. Only a `session` signs in: every accepted create/login/resume
 * sends it first. An `error` before it is the refusal. Anything else (the greeting the server sends on connect)
 * is terminal text and must never pass for a sign-in.
 */
export function signInStep(msg: ServerReply, authed: boolean): "session" | "refused" | "entryRefused" | "stopped" | "terminal" {
  if (msg?.type === "session" && typeof msg.token === "string" && typeof msg.expiresAt === "number") return "session";
  // `kept`: the credential stands and only the entry was refused (a duplicate, the CHARSONLINE cap, a full realm).
  // `stopped`: the edge turned the socket away while the game server is stopped (packages/edge turnAway); no credential was
  // judged, so a resume's token stands (SYS-platform-beta/client-stopped-text-view, s499 live).
  if (!authed && msg?.type === "error") return msg.kept === true ? "entryRefused" : msg.stopped === true ? "stopped" : "refused";
  return "terminal";
}
