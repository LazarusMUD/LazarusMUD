import { formatToRegExp, fromOriginals, roleList } from "@lazarus/automation/model/originals";
import type { OriginalsClientRole } from "@lazarus/protocol/originalsClient";

/**
 * SYS-platform-beta/v15-player-options (A9; owner picks s739 1A 2A 3A 4A): the game's `set` switches as a Game Options place.
 * Each change sends the game's own `set <word> <value>` (engine commands/prefs.ts `setCommand`, MARGC == 3), and the game's reply
 * prints as if typed. State is read only from lines the game printed: PROFILE's option rows (role `profileRows`) and each SET
 * reply (roles `set*`), so the place shows nothing `profile` does not. Everyday options only (pick 4A): no statline, palette,
 * gender, suicide password, broadcast channel or keep-experience; those stay typed.
 *
 * Labels are plain words sourced from what each switch does (pick 2A), with the `set` word under them; ids cite the reply lines:
 * - gossip / auction: whether you receive those messages; the rate is how many reach you per 3 s
 *   (chat.ts:56, the recipient's quota; PROFILE row).
 * - telepath: telepaths blocked or not. entrances: game broadcasts, arrivals and exits among them (25cc / 2610).
 * - page: paging on or off (2751 / 276b); maxpages: pages that reach you per 3 s (chat.ts:176, the target's quota).
 * - gang: all gang members or online ones only (2786 / 27aa), a gang member only (PROFILE prints its row only then).
 * - talk: fast sends any line the game does not know to the room (2d78); slow needs the talk mark first (2dc2).
 * - responses: short or full replies when you talk (244d / 2422).
 * - interrupt (`set interrupt`) is not offered (owner s753, client-drop-interrupt-option): the game command stays; its PROFILE row and
 *   SET replies are matched and read as nothing.
 * - warning: the game warns and stops most evil acts (252e; F-100, combat/evilPoints.ts).
 * - receive: take or refuse items and coins from players (26e5 / 271d).
 * - follow: blind shows only that you moved while following (269d); normal shows the rooms (2661).
 * - messages: important / some / all messages (2826 / 287b / 2856). style: fantasy or technical wording (22bf / 22ed).
 */
export type GameOptionId =
  | "gossip" | "maxgossip" | "auction" | "maxauction" | "telepath" | "entrances" | "page" | "maxpages" | "gang"
  | "talk" | "responses" | "warning" | "receive" | "follow" | "messages" | "style";

export type GameOptionGroup = "Chat" | "Combat" | "Items" | "Game Text";

export interface GameOption {
  id: GameOptionId;
  group: GameOptionGroup;
  label: string;
  /** The `set` keyword the option sends (shown under the label). */
  word: string;
  /** switch: values "on" / "off" as the label reads; choice: the listed values; rate: a number 1..255. */
  kind: "switch" | "choice" | "rate";
  /** choice: value (the `set` value word) and its plain label, in display order. */
  choices?: { value: string; label: string }[];
  /** switch: the `set` value words for on and off when they are not "on" / "off". */
  setWords?: { on: string; off: string };
  /** The rate this switch carries under it (pick 3A). */
  rate?: GameOptionId;
  /** Shown only for a gang member (PROFILE prints the row only then). */
  gangOnly?: boolean;
}

export const GAME_OPTIONS: GameOption[] = [
  { id: "gossip", group: "Chat", label: "Hear Gossip", word: "gossip", kind: "switch", rate: "maxgossip" },
  { id: "maxgossip", group: "Chat", label: "Most Gossips Every 3 Seconds", word: "maxgossip", kind: "rate" },
  { id: "auction", group: "Chat", label: "Hear Auctions", word: "auction", kind: "switch", rate: "maxauction" },
  { id: "maxauction", group: "Chat", label: "Most Auctions Every 3 Seconds", word: "maxauction", kind: "rate" },
  { id: "telepath", group: "Chat", label: "Let Players Telepath You", word: "telepath", kind: "switch" },
  { id: "page", group: "Chat", label: "Let Players Page You", word: "page", kind: "switch", rate: "maxpages" },
  { id: "maxpages", group: "Chat", label: "Most Pages Every 3 Seconds", word: "maxpages", kind: "rate" },
  { id: "gang", group: "Chat", label: "Gang Members Shown", word: "gang", kind: "choice", gangOnly: true,
    choices: [{ value: "all", label: "All" }, { value: "online", label: "Online Only" }] },
  { id: "talk", group: "Chat", label: "Unknown Lines Talk to the Room", word: "talk", kind: "switch", setWords: { on: "fast", off: "slow" } },
  { id: "responses", group: "Chat", label: "Replies When You Talk", word: "responses", kind: "choice",
    choices: [{ value: "brief", label: "Brief" }, { value: "verbose", label: "Full" }] },
  { id: "warning", group: "Combat", label: "Stop Me Before Evil Acts", word: "warning", kind: "switch" },
  { id: "receive", group: "Items", label: "Accept Gifts From Players", word: "receive", kind: "switch" },
  { id: "entrances", group: "Game Text", label: "See Game Broadcasts", word: "entrances", kind: "switch" },
  { id: "follow", group: "Game Text", label: "Room Text While Following", word: "follow", kind: "choice",
    choices: [{ value: "normal", label: "Full" }, { value: "blind", label: "Moves Only" }] },
  { id: "messages", group: "Game Text", label: "Message Detail", word: "messages", kind: "choice",
    choices: [{ value: "low", label: "Important Only" }, { value: "medium", label: "Some" }, { value: "high", label: "All" }] },
  { id: "style", group: "Game Text", label: "Message Style", word: "style", kind: "choice",
    choices: [{ value: "fantasy", label: "Fantasy" }, { value: "technical", label: "Technical" }] },
];

export const GAME_OPTION_GROUPS: GameOptionGroup[] = ["Chat", "Combat", "Items", "Game Text"];

export type GameOptionState = Partial<Record<GameOptionId, string>>;

const byId = new Map(GAME_OPTIONS.map((o) => [o.id, o]));

/** The line a change sends: the game's own `set <word> <value>`; null for a value the option does not take. */
export function setCommandFor(id: GameOptionId, value: string): string | null {
  const o = byId.get(id);
  if (!o) return null;
  if (o.kind === "rate") {
    const n = Math.trunc(Number(value));
    return Number.isFinite(n) && n >= 1 && n <= 255 ? `set ${o.word} ${n}` : null; // ATOL, kept to a byte (prefs.ts maxSetter)
  }
  if (o.kind === "switch") {
    if (value !== "on" && value !== "off") return null;
    return `set ${o.word} ${o.setWords ? o.setWords[value] : value}`;
  }
  return o.choices?.some((c) => c.value === value) ? `set ${o.word} ${value}` : null;
}

/**
 * PROFILE's value words (engine commands/prefs.ts `profileCommand`: the `%s` it fills, engine literals, not world text), per row
 * of role `profileRows` in its order, mapped to each option's own value. A row with a count (258c, 262e) also sets the rate.
 */
const PROFILE_ROWS: ({ id: GameOptionId; words: Record<string, string>; rate?: GameOptionId } | null)[] = [
  { id: "talk", words: { Fast: "on", Slow: "off" } },
  { id: "follow", words: { Blind: "blind", Normal: "normal" } },
  null, // Brawl (interrupt): not offered; the row is still the game's, so it is matched and read as nothing
  { id: "receive", words: { Enabled: "on", Disabled: "off" } },
  { id: "warning", words: { Yes: "on", No: "off" } },
  { id: "telepath", words: { Yes: "on", No: "off" } },
  { id: "entrances", words: { Yes: "off", No: "on" } }, // asks whether they are blocked: Yes = not seen
  { id: "gossip", words: { Yes: "on", No: "off" }, rate: "maxgossip" },
  { id: "auction", words: { Yes: "on", No: "off" }, rate: "maxauction" },
  { id: "gang", words: { All: "all", Online: "online" } },
  { id: "messages", words: { High: "high", Medium: "medium", Low: "low" } },
  { id: "page", words: { Ok: "on", Off: "off" }, rate: "maxpages" },
  { id: "responses", words: { Brief: "brief", Verbose: "verbose" } },
  { id: "style", words: { Technical: "technical", Fantasy: "fantasy" } },
];

/** SET's replies: each role's lines in order, the value each one leaves. */
const REPLIES: { role: OriginalsClientRole; id: GameOptionId; values: string[] }[] = [
  { role: "setGossip", id: "gossip", values: ["off", "on"] },
  { role: "setAuction", id: "auction", values: ["off", "on"] },
  { role: "setTelepath", id: "telepath", values: ["off", "on"] },
  { role: "setEntrances", id: "entrances", values: ["off", "on"] },
  { role: "setPage", id: "page", values: ["off", "on"] },
  { role: "setTalk", id: "talk", values: ["off", "on"] },
  { role: "setTalkLine", id: "talk", values: ["off", "on"] },
  { role: "setResponses", id: "responses", values: ["verbose", "brief"] },
  { role: "setWarning", id: "warning", values: ["off", "on"] },
  { role: "setReceive", id: "receive", values: ["off", "on"] },
  { role: "setFollow", id: "follow", values: ["normal", "blind"] },
  { role: "setGang", id: "gang", values: ["all", "online"] },
  { role: "setStyle", id: "style", values: ["fantasy", "technical", "technical"] },
  { role: "setMessages", id: "messages", values: ["low", "medium", "high"] },
];
const RATE_REPLIES: GameOptionId[] = ["maxpages", "maxgossip", "maxauction"]; // role setRates, in its order

const lineRe = (format: string | undefined): RegExp | null => {
  const l = format?.replace(/\r/g, "").trim();
  return l ? new RegExp(`^\\s*${formatToRegExp(l)}\\s*$`) : null;
};

const matchers = fromOriginals(() => {
  const rows = roleList("profileRows").map((f, i) => ({ re: lineRe(f), row: PROFILE_ROWS[i] }));
  const replies = REPLIES.flatMap((r) => roleList(r.role).map((f, i) => ({ re: lineRe(f), id: r.id, value: r.values[i] })));
  const rates = roleList("setRates").map((f, i) => ({ re: lineRe(f), id: RATE_REPLIES[i] }));
  return { rows, replies, rates };
});

/**
 * What one plain game line says about the options, or null. Anchored to the whole line, so a player who says those words is not
 * taken for the game; a line the world did not send (role missing) is never matched.
 */
export function gameOptionsFromLine(line: string): GameOptionState | null {
  const { rows, replies, rates } = matchers();
  for (const { re, row } of rows) {
    const m = re ? re.exec(line) : null;
    if (!m) continue;
    if (!row) return null;
    const v = row.words[m[1].trim()];
    if (v === undefined) return null;
    const out: GameOptionState = { [row.id]: v };
    if (row.rate && m[2] !== undefined) out[row.rate] = String(Number(m[2]));
    return out;
  }
  for (const r of replies) if (r.re?.test(line)) return { [r.id]: r.value };
  for (const r of rates) {
    const m = r.re?.exec(line);
    if (m) return { [r.id]: String(Number(m[1])) };
  }
  return null;
}

/** The options a place shows: every everyday option, the gang row only for a character PROFILE printed it for. */
export function shownOptions(state: GameOptionState): GameOption[] {
  return GAME_OPTIONS.filter((o) => !o.gangOnly || state[o.id] !== undefined);
}
