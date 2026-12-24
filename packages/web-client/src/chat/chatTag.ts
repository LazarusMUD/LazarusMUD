/**
 * SYS-platform-beta/client-chat-pane: the engine's typed chat tag on a `narrative` message (engine net/protocol.ts `ChatTag`).
 * Metadata only: the text is the line every client gets, and the terminal shows it as before. The parser is tolerant: an
 * absent or malformed tag means the line is not chat, and a bad optional field is dropped, never guessed.
 */
export const CHAT_CHANNELS = ["room", "gossip", "auction", "broadcast", "gang", "telepath", "sysop"] as const;
export type ChatChannel = (typeof CHAT_CHANNELS)[number];

export interface ChatTag {
  ch: ChatChannel;
  /** The other person when the line names them (telepath: the sender if received, the target on your Sent / Not Sent line). */
  who?: string;
  /** Your own echo or send confirmation. */
  mine?: true;
  /** Only on your own telepath-sent echo: the text you typed. */
  said?: string;
  /** Broadcast only: the channel number. */
  chan?: number;
}

/** Longest name kept from a tag (a given name is far shorter; anything longer is not a name). */
// cap: source packages/engine/src/net/creation.ts:63 a character name is 10 + 1 + 18 = 29 characters at most; 40 leaves room for a title or prefix
const WHO_MAX = 40;

/** The tag from a message's `chat` field, or null when it is absent or not a chat tag. */
export function parseChatTag(raw: unknown): ChatTag | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const v = raw as Record<string, unknown>;
  if (typeof v.ch !== "string" || !(CHAT_CHANNELS as readonly string[]).includes(v.ch)) return null;
  const tag: ChatTag = { ch: v.ch as ChatChannel };
  if (typeof v.who === "string") {
    const who = v.who.trim();
    if (who && who.length <= WHO_MAX && !/[\x00-\x1f]/.test(who)) tag.who = who;
  }
  if (v.mine === true) tag.mine = true;
  if (typeof v.said === "string" && v.said.length > 0) tag.said = v.said;
  if (typeof v.chan === "number" && Number.isInteger(v.chan) && v.chan >= 0 && v.chan <= 255) tag.chan = v.chan;
  return tag;
}
