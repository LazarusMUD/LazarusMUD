/**
 * The host's line limits (SYS-platform-beta/engine-input-line-260; owner picks s645-s646, ADR-0021 modernize freely).
 *
 * Vanilla's BBS line editor took 260 characters a line (prefix included) and dropped a longer one with no text; 310+ ejected
 * the user to the menu (s644 oracle capture, mmud/docs/ideas/client-caps-audit-s643.md). That is a DOS host limit, not game
 * content, so the engine does not copy it (no-finding: host input limit, ADR-0021). Instead:
 *  - a chat message body (gossip, auction, telepath, directed speech, broadcast, gang, say, yell) is refused past
 *    CHAT_BODY_MAX with a notice that names the count, and nothing is sent;
 *  - any typed line is refused past LINE_MAX (the body plus room for a verb and a telepath name), so no command reaches the
 *    game at the 16 KB WebSocket frame size (platform/rateLimit.ts `maxPayloadBytes`).
 * The web client counts down to the same numbers (web-client chat/lineLimit.ts) and never sends an over-long line.
 */

/** The longest chat message body, in characters (owner s645: 500). */
export const CHAT_BODY_MAX = 500;
/** The longest typed line, in characters (owner s646: 600 = 500 + room for the verb and a name). */
export const LINE_MAX = 600;

/** The notice for a chat body past the cap; nothing was sent. */
export function chatTooLongText(length: number): string {
  return `That message is ${length} characters long. The limit is ${CHAT_BODY_MAX}, so it wasn't sent. Shorten it and try again.`;
}

/** The notice for a typed line past the cap; it did not run. */
export function lineTooLongText(length: number): string {
  return `That line is ${length} characters long. The limit is ${LINE_MAX}, so it didn't run. Shorten it and try again.`;
}

/** The refusal for a chat body, or null when it fits. */
export function chatBodyRefusal(body: string): string | null {
  return body.length > CHAT_BODY_MAX ? chatTooLongText(body.length) : null;
}
