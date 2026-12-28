/**
 * The line limit the player sees (SYS-platform-beta/client-line-limit-260; owner picks s645-s646). The server refuses a chat
 * message body over 500 characters and any typed line over 600 (engine commands/chatLimit.ts). The client counts down to
 * the same number so a long line is never cut or refused out of sight: a counter shows from 80% of the limit, turns red
 * past it, and the box won't send until the text fits. Nothing is ever trimmed.
 *
 * The chat box's text is the body. On the command line, a chat form (`.`, `"`, `'`, `-`, `/name`, `>name`, GOSSIP,
 * AUCTION, BROADCAST, BROADGANG/BG/GB, WHISPER name) counts its body; any other line counts whole against the same 500
 * (a plain line is speech, and no other command needs that much).
 */

// cap: source packages/engine/src/commands/chatLimit.ts:15 CHAT_BODY_MAX 500, the server's chat message limit
export const CHAT_BODY_MAX = 500;
/** The counter appears at this share of the limit (owner s646: Discord-style, from 80%). */
const SHOW_AT = 0.8;

/** A typed verb `word` matches `full` from its minimum abbreviation (the game's command table, engine commands/command-table.ts). */
const verbIs = (word: string, full: string, min: number) => word.length >= min && full.startsWith(word);

/** The chat body a command-line `line` carries, or the whole line when it is no chat form. */
export function countedText(line: string): string {
  const text = line.trim();
  const lead = text[0];
  if (lead === "." || lead === '"' || lead === "'" || lead === "-") return text.slice(1);
  if (lead === "/" || lead === ">") return text.replace(/^.\S*\s*/, "");
  const m = /^(\S+)\s+(.*)$/s.exec(text);
  if (!m) return text;
  const word = m[1].toLowerCase();
  const rest = m[2];
  if (verbIs(word, "gossip", 3) || verbIs(word, "auction", 3) || verbIs(word, "broadcast", 2) || verbIs(word, "broadgang", 6) || word === "bg" || word === "gb") return rest;
  if (verbIs(word, "whisper", 3)) return rest.replace(/^\S+\s*/, "");
  return text;
}

export interface LineCount {
  /** Characters counted against the limit. */
  used: number;
  /** Characters left (negative when over). */
  left: number;
  /** Show the counter (from 80% of the limit). */
  show: boolean;
  /** Past the limit: the box won't send. */
  over: boolean;
}

/** The count for a body of `length` characters. */
export function lineCount(length: number): LineCount {
  return { used: length, left: CHAT_BODY_MAX - length, show: length >= CHAT_BODY_MAX * SHOW_AT, over: length > CHAT_BODY_MAX };
}

/** What the counter says, and its hover text. */
export function counterLabel(c: LineCount): { text: string; title: string } {
  const n = Math.abs(c.left);
  const chars = n === 1 ? "character" : "characters";
  return c.over
    ? { text: String(c.left), title: `${n} ${chars} over the ${CHAT_BODY_MAX} limit` }
    : { text: String(c.left), title: `${n} ${chars} left of ${CHAT_BODY_MAX}` };
}
