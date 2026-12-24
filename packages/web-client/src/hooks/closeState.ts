import { CONNECTION_CLOSED, REQUEST_REFUSED } from "./connectionText.js";
import type { ConnectionState } from "./useGameConnection.js";

/** The engine's close code after a completed `quit` (net/protocol.ts `CLOSE_QUIT`). */
export const CLOSE_QUIT = 4000;
/** A save-and-logoff to the character list with the `closing` line (net/protocol.ts `CLOSE_TO_LIST`): maintenance, a full realm. */
export const CLOSE_TO_LIST = 4001;
/** The sandbox play socket's refusals (engine content/sandboxPlay.ts `bridgePlaySocket`): no live ticket, and no sandbox (Stop, idle stop, a failed worker). */
export const CLOSE_NO_TICKET = 4401;
export const CLOSE_SANDBOX_GONE = 4404;

/**
 * SYS-platform-beta/editor-sandbox-play-ended (editor-experience §17.3): on the sandbox play page these two closes end play.
 * There is nothing to reconnect to, so the page shows Play Ended, never Connection Lost and never a resume.
 */
export function endsPlay(embedded: boolean, code: number): boolean {
  return embedded && (code === CLOSE_SANDBOX_GONE || code === CLOSE_NO_TICKET);
}

/** Where the game socket's close leaves the page: `closing` is the server's last `closing` line, if one came. */
export function stateAfterClose(prev: ConnectionState, code: number, closing: { text: string; expired: boolean } | null, embedded = false): ConnectionState {
  if (prev.status === "error" || prev.status === "lobby") return prev;
  // The sign-in is gone with the sandbox: the empty notice sends the play page to its Play Ended card (EmbeddedEnded).
  if (endsPlay(embedded, code)) return { status: "error", message: "", signInAgain: true };
  if (closing?.expired) return { status: "error", message: closing.text || "Please sign in again.", signInAgain: true };
  // Saved and logged off (maintenance, or the train exit into a full realm): back to the character list with the line
  // (the sign-in still works).
  if (code === CLOSE_TO_LIST) return { status: "lobby", left: true, reason: "refused", notice: closing?.text || REQUEST_REFUSED };
  if (closing?.text && prev.status === "connected") return { status: "error", message: closing.text };
  if (code === CLOSE_QUIT) return { status: "lobby", left: true, reason: "quit" };
  if (prev.status === "connected") return { status: "disconnected" };
  return { status: "error", message: CONNECTION_CLOSED };
}
