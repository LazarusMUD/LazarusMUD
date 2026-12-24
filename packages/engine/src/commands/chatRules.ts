/**
 * The host's chat moderation (ADR-0021, not the original's): a player's own lasting ignore list, and the sysop's mute.
 * SYS-platform-beta/chat-ignore-player, SYS-platform-beta/chat-mute-account. The original's FORGET (commands/chat.ts) is separate and unchanged.
 *
 * Only typed words are hidden or stopped. Every sender asks `chatRefusal` before it sends and `hearsChat` for each listener;
 * platform/chatRules.test.ts lists every chat path and fails when a new one is missing.
 */
import type { Player } from "../types/player.js";
import { banEndWords, sentence } from "../platform/bans.js";
import { defaultClock, type Clock } from "../util/rng.js";
import { chatBodyRefusal } from "./chatLimit.js";

export interface MuteFacts {
  reason: string;
  /** ISO end, or null for until lifted. */
  until: string | null;
  showReason: boolean;
}

/** What the server knows of the account behind a character in the game; set at entry, changed in place. Never sent to anyone. */
export interface PlayerChatRules {
  account: number;
  /** The accounts this player ignores. */
  ignored: ReadonlySet<number>;
  mute?: MuteFacts;
}

/** Does `listener` get words `speaker` typed? False only when the listener ignores the speaker's account. */
export function hearsChat(listener: Player, speaker: Player): boolean {
  const from = speaker.chatRules?.account;
  return from === undefined || listener.id === speaker.id || !listener.chatRules?.ignored.has(from);
}

export function muteText(mute: MuteFacts): string {
  const reason = mute.reason.trim();
  const until = mute.until ? `until ${banEndWords(mute.until)}` : "until the sysop lifts it";
  return `The sysop has muted your chat ${until}.${mute.showReason && reason ? ` Reason: ${sentence(reason)}` : ""}`;
}

/** Why a player's typed words are not sent (muted, or too long), or null when they may go. */
export function chatRefusal(speaker: Player, body: string, clock: Clock = defaultClock): string | null {
  const mute = speaker.chatRules?.mute;
  if (mute && (mute.until === null || Date.parse(mute.until) > clock.now())) return muteText(mute);
  return chatBodyRefusal(body);
}
