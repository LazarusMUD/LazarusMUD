/**
 * Saved preference bits (DB `chat_prefs`): gossip off, auction off, brief display mode, and (not vanilla) whether the character
 * has seen the Discord relay notice (commands/gossipRelay.ts; an older save has the bit clear, so it reads as not seen).
 */
import type { Player } from "../types/player.js";

type ChatPrefField = "gossipOff" | "auctionOff" | "brief" | "discordNoticeSeen";

export function chatPrefsBits(p: Pick<Player, ChatPrefField>): number {
  return (p.gossipOff ? 1 : 0) | (p.auctionOff ? 2 : 0) | (p.brief ? 4 : 0) | (p.discordNoticeSeen ? 8 : 0);
}

export function chatPrefsFromBits(bits: number): Pick<Player, ChatPrefField> {
  return { gossipOff: (bits & 1) !== 0, auctionOff: (bits & 2) !== 0, brief: (bits & 4) !== 0, discordNoticeSeen: (bits & 8) !== 0 };
}
