/**
 * SYS-platform-beta/addon-discord-gossip D1: the game's end of the gossip relay a console add-on runs (the Discord add-on,
 * packages/addon-discord; owner picks s780, mmud/docs/ideas/addon-candidates-s768.md §1). Not vanilla: an addition the
 * sysop turns on, so its words are ours (ADR-0021) and a world without the add-on behaves exactly as before.
 *
 * Out: a player's gossip that went out is handed to the relay's listeners (the console channel), only while a console has
 * the relay on (`setOn`, from the channel's `sub` message; off whenever no console is connected). Nothing is queued: a
 * gossip said while the relay is off or the console is away is never relayed. The sender's first relayed gossip also gets
 * a one-time notice (`DISCORD_NOTICE`, saved per character: Player.discordNoticeSeen).
 *
 * In: `postDiscordGossip` sends `[Discord] <name> gossips: <text>` to every player in the game through the same skips a
 * player's gossip meets (gossip off, the receiver's double-tick quota, the chat body cap), tagged for the chat pane as a
 * gossip from "[Discord] <name>". One Discord sender (keyed by `from`, the add-on's stable id for the person, else the name)
 * may post as often as a recipient's quota lets a player be heard, CHANNEL_RATE_MAX per MEDIUM window, and all Discord
 * senders together DISCORD_POSTS_ALL_PER_WINDOW (`resetWindow`, run by the MEDIUM tick). The text is cleaned as a typed
 * line is (net/server/shared.ts stripControlChars); a name with a control, format or bidi character is refused.
 */
import type { ChatTag } from "@lazarus/protocol/messages";
import type { Player } from "../types/player.js";
import { paletteColour, Slot } from "../player/palette.js";
import { chatBodyRefusal } from "./chatLimit.js";
import { PREF_DEFAULTS } from "../player/prefs.js";
import { stripControlChars } from "../net/server/shared.js";

/** The rate a Discord name may post at, per MEDIUM window: a player recipient's default quota (chat.ts CHANNEL_RATE_MAX). */
// cap: source the receiver's +0x6ef default (3), applied to one Discord sender
export const DISCORD_POSTS_PER_WINDOW = 3;
/** All Discord senders together, per MEDIUM window: a crowd of names (or one person under many) never fills the gossip. */
// cap: abuse Discord posts per MEDIUM window, all senders
export const DISCORD_POSTS_ALL_PER_WINDOW = 6;
/** A Discord display name is at most 32 characters (Discord's own limit); a longer `who` is refused. */
// cap: source Discord display-name length
export const DISCORD_NAME_MAX = 32;
/** The prefix every relayed line and chat-pane name carries, so a Discord poster never reads as a player. */
export const DISCORD_TAG = "[Discord]";
/** Shown once per character, after its first gossip that the relay carried out (our words, style guide §1: host text). */
export const DISCORD_NOTICE = "Your gossip is also posted to this server's Discord.";

export type GossipListener = (who: string, text: string) => void;
export type DiscordPostResult = "sent" | "limited" | { refused: string };

export class GossipRelay {
  private on = false;
  private readonly listeners = new Set<GossipListener>();
  /** Posts per Discord sender key in this MEDIUM window, and by all senders. */
  private readonly posts = new Map<string, number>();
  private allPosts = 0;

  /** The console turned the relay on or off (off too when the console goes away). */
  setOn(on: boolean): void {
    this.on = on;
  }

  get isOn(): boolean {
    return this.on && this.listeners.size > 0;
  }

  /** A listener for relayed gossip; returns the unsubscribe. */
  listen(fn: GossipListener): () => void {
    this.listeners.add(fn);
    return () => void this.listeners.delete(fn);
  }

  /** A player's gossip went out: hand it on when the relay is on. Returns whether it was relayed. */
  relay(who: string, text: string): boolean {
    if (!this.isOn) return false;
    for (const f of this.listeners) f(who, text);
    return true;
  }

  /** One more post by sender `key` in this window, or false once it (or all Discord senders together) had its share. */
  takePost(key: string): boolean {
    const k = key.normalize("NFKC").toLowerCase();
    const n = this.posts.get(k) ?? 0;
    if (n >= DISCORD_POSTS_PER_WINDOW || this.allPosts >= DISCORD_POSTS_ALL_PER_WINDOW) return false;
    this.posts.set(k, n + 1);
    this.allPosts++;
    return true;
  }

  /** The MEDIUM tick: every Discord name's count starts over, as the players' gossip counters do. */
  resetWindow(): void {
    this.posts.clear();
    this.allPosts = 0;
  }
}

/** A character a Discord name may not hold: C0/C1 controls, private use (as a typed line, stripControlChars), and the
 *  zero-width, bidi and other format characters that would make one name read as another. */
// eslint-disable-next-line no-control-regex
const NAME_BAD = /[\x00-\x1f\x7f-\x9f\uE000-\uF8FF\u00AD\u200B-\u200F\u202A-\u202E\u2060-\u206F\uFEFF]/;

/** Why a Discord name or text is refused, or null when it may be sent (`text` already cleaned: `cleanDiscordText`). */
export function discordPostRefusal(who: string, text: string): string | null {
  if (!who.trim()) return "The Discord name is empty.";
  if (who.length > DISCORD_NAME_MAX) return `The Discord name is longer than ${DISCORD_NAME_MAX} characters.`;
  if (NAME_BAD.test(who)) return "The Discord name has a control or format character in it.";
  if (!text.trim()) return "The message is empty.";
  return chatBodyRefusal(text);
}

/** A Discord message's text cleaned as a typed line is (net/server/shared.ts stripControlChars), then trimmed. */
export function cleanDiscordText(text: string): string {
  return stripControlChars(text).trim();
}

/** What `postDiscordGossip` needs from the game server. */
export interface DiscordPostIo {
  players(): Iterable<Player>;
  sendToPlayer(id: number, text: string, chat: ChatTag): void;
  sendToPlayerNoPrompt(id: number, text: string, chat: ChatTag): void;
}

/**
 * A Discord message into the game's gossip. Each recipient meets a player gossip's skips (chat.ts channelCommand): hung up or
 * gossip off, then the two quota passes (the head line alone when only the first passes).
 */
export function postDiscordGossip(relay: GossipRelay, io: DiscordPostIo, who: string, text: string, from?: string): DiscordPostResult {
  const name = who.trim();
  const body = cleanDiscordText(text);
  const refused = discordPostRefusal(name, body);
  if (refused) return { refused };
  if (!relay.takePost(from?.trim() ? `id:${from.trim()}` : `name:${name}`)) return "limited";
  const label = `${DISCORD_TAG} ${name}`;
  const head = `${label} gossips: `;
  const tag: ChatTag = { ch: "gossip", who: label };
  for (const p of io.players()) {
    if (p.hungUp || p.gossipOff) continue;
    const gotHead = passQuota(p);
    const gotBody = passQuota(p);
    if (gotHead && gotBody) io.sendToPlayer(p.id, `${head}${paletteColour(p, Slot.Channel)}${body}`, tag);
    else if (gotHead) io.sendToPlayerNoPrompt(p.id, head, tag);
  }
  return "sent";
}

/** The receiver's gossip quota pass, as chat.ts `passRate` (one `_TELL_GAME` pass). */
function passQuota(p: Player): boolean {
  const n = p.gossipCount ?? 0;
  if (n > (p.maxGossip ?? PREF_DEFAULTS.maxGossip)) return false;
  p.gossipCount = n + 1;
  return true;
}
