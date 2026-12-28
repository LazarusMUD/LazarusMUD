import type { ReceivedServerMessage } from "@lazarus/protocol/messages";
import { notices } from "./announcements.js";

/**
 * The notice for a `requestAnswered` message (wording-polish, audit gap 21): it says what happened, so a close without a
 * reply or a reopen is not called an answer.
 */
export function requestNoticeText(msg: { id: unknown; kind?: string; outcome?: string }): string {
  const what = msg.kind === "bug" ? "bug report" : "request";
  if (msg.outcome === "reopened") return `The sysop reopened your ${what} #${msg.id}.`;
  if (msg.outcome === "closed") {
    return msg.kind === "bug"
      ? `The sysop closed your bug report #${msg.id}. Thank you.`
      : `The sysop closed your request #${msg.id} without a reply.`;
  }
  return `The sysop answered your ${what} #${msg.id}: see Message Sysop.`;
}

/**
 * A server frame about the player's requests: an answer goes into Notices, a "seen" from any character of the account takes
 * them out (SYS-platform-beta/request-notices-clear-everywhere). Returns the Message Sysop number, or null for any other frame.
 */
export function takeRequestFrame(msg: ReceivedServerMessage | null, tellSeen: (marks: string[]) => void): number | null {
  if (msg?.type === "requestsSeen") {
    notices.answersSeen(msg.marks ?? null);
    return Number(msg.unread) || 0;
  }
  if (msg?.type !== "requestAnswered") return null;
  // Cleared while disconnected: the server did not hear of it, so it announces the answer again on entry. Tell it now.
  if (msg.mark !== undefined && notices.wasCleared(msg.mark)) tellSeen([msg.mark]);
  // Negative ids keep these apart from announcements; bug reports and requests number separately.
  else notices.add({ id: msg.kind === "bug" ? -1_000_000 - Number(msg.id) : -Number(msg.id), text: requestNoticeText(msg), at: Date.now(),
    ...(msg.mark !== undefined ? { mark: msg.mark } : {}) });
  return Number(msg.unread) || 0;
}
