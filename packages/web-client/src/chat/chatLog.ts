import { formatToRegExp, fromOriginals, roleLine } from "@lazarus/automation/model/originals";
import type { ChatChannel, ChatTag } from "./chatTag.js";

/**
 * SYS-platform-beta/client-chat-pane (mmud/docs/ideas/client-chat-pane.md): the Chat pane's state, free of React. Every line
 * is a copy of a tagged game line the terminal also shows; nothing here is resolved or guessed (a neighbour's yell stays
 * "Someone", a stays as it is, a gossip head with no body stays a head).
 *
 * Lines sit in buckets: one per channel tab, one per telepath person (`@name`), and `telepath` for a telepath line that
 * names nobody (shown in All only). Tabs are views over the buckets; All merges the ones not muted.
 */

/** A tab the pane can show: All, a channel, or a telepath person (`@` + the lower-cased name). */
export type TabId = "all" | Exclude<ChatChannel, "telepath"> | `@${string}`;

export interface ChatLine {
  /** Arrival order across every bucket (All sorts by it). */
  seq: number;
  /** When this client got it (ms). */
  at: number;
  ch: ChatChannel;
  /** The line as the game wrote it, colours stripped. */
  text: string;
  who?: string;
  mine?: true;
  said?: string;
  /** An operator announcement's id (the sysop channel): a resent announcement is kept once. */
  aid?: number;
}

export interface ChatPerson {
  /** Lower-cased name: the bucket and tab id after the `@`. */
  key: string;
  /** The name as the game wrote it. */
  name: string;
  /** Closed tabs keep their lines (All still shows them); the next telepath opens the tab again. */
  open: boolean;
}

export interface ChatState {
  version: 1;
  seq: number;
  logs: Readonly<Record<string, readonly ChatLine[]>>;
  people: readonly ChatPerson[];
  unread: Readonly<Record<string, number>>;
  muted: readonly string[];
  /** The broadcast channel this client knows the character is on: null = not known yet, 0 = none. */
  channel: number | null;
  /** The tab last picked. */
  tab: TabId;
}

/** Lines kept per bucket (and shown in All). */
// cap: budget localStorage holds about 5 MB; 500 lines x ~150 B x (All + ~35 buckets) is about 2.6 MB worst case; owner may raise
export const CHAT_MAX_LINES = 500;
/** Telepath people kept; past this the oldest closed one (and its lines) goes. */
// cap: budget the same 5 MB localStorage: 30 people x 500 lines x ~150 B is about 2.2 MB; owner may raise
export const CHAT_MAX_PEOPLE = 30;

export const EMPTY_CHAT: ChatState = { version: 1, seq: 0, logs: {}, people: [], unread: {}, muted: [], channel: null, tab: "all" };

/**
 * The channel tabs in strip order, after All (owner s641, SYS-platform-beta/chat-fixed-channel-tabs): Room, then the rest
 * alphabetically. Every one is there from the start, except Gang, shown only while the character is in a gang.
 */
export const CHANNEL_TABS = ["room", "auction", "broadcast", "gang", "gossip", "sysop"] as const;

const LABELS: Record<(typeof CHANNEL_TABS)[number], string> = {
  room: "Room", gossip: "Gossip", auction: "Auction", broadcast: "Broadcast", gang: "Gang", sysop: "Sysop",
};

/** The short tag a line carries in the All tab (the verbs players type: gos, auc, br, bg). */
export const CHANNEL_CHIP: Record<ChatChannel, string> = {
  room: "room", gossip: "gos", auction: "auc", broadcast: "br", gang: "gang", telepath: "tele", sysop: "sysop",
};

export const personTab = (name: string): TabId => `@${name.toLowerCase()}`;
export const isPersonTab = (tab: string): tab is `@${string}` => tab.startsWith("@");

/** The bucket a line goes to. */
export function bucketOf(ch: ChatChannel, who?: string): string {
  if (ch === "telepath") return who ? personTab(who) : "telepath";
  return ch;
}

/** The tab label: a channel's name, or a person's name as the game wrote it. */
export function tabLabel(state: ChatState, tab: TabId): string {
  if (tab === "all") return "All";
  if (isPersonTab(tab)) return state.people.find((p) => `@${p.key}` === tab)?.name ?? tab.slice(1);
  return LABELS[tab];
}

/**
 * The tabs shown, in order: All, every channel tab (`CHANNEL_TABS`; Gang only when `inGang`: the character's own gang, which
 * `who` shows them), then the open people in the order they opened.
 */
export function visibleTabs(state: ChatState, inGang = false): TabId[] {
  const tabs: TabId[] = ["all"];
  for (const ch of CHANNEL_TABS) if (ch !== "gang" || inGang) tabs.push(ch);
  for (const p of state.people) if (p.open) tabs.push(`@${p.key}`);
  return tabs;
}

/** What the pane shows on `tab`. All merges every bucket that is not muted, in arrival order, the latest `CHAT_MAX_LINES`. */
export function linesOf(state: ChatState, tab: TabId): readonly ChatLine[] {
  if (tab !== "all") return state.logs[tab] ?? [];
  const merged: ChatLine[] = [];
  for (const [bucket, lines] of Object.entries(state.logs)) if (!state.muted.includes(bucket)) merged.push(...lines);
  merged.sort((a, b) => a.seq - b.seq);
  return merged.slice(-CHAT_MAX_LINES);
}

/** The count on the Chat chip (phone, and desktop while the window is hidden): every shown, unmuted tab's unread. */
export function totalUnread(state: ChatState, inGang = false): number {
  let n = 0;
  for (const tab of visibleTabs(state, inGang)) if (!state.muted.includes(tab)) n += state.unread[tab] ?? 0;
  return n;
}

/**
 * The state after a tagged line arrives. `viewing` is the tab on screen in a visible pane (null when the pane is hidden or
 * this character's view is not on screen). A line lights its tab unless that tab, or All, is on screen, the tab is muted, or
 * the line is the player's own.
 */
export function addLine(state: ChatState, tag: ChatTag, text: string, at: number, viewing: TabId | null, aid?: number): ChatState {
  const bucket = bucketOf(tag.ch, tag.who);
  const log = state.logs[bucket] ?? [];
  if (aid !== undefined && log.some((l) => l.aid === aid && l.text === text)) return state;
  const seq = state.seq + 1;
  const line: ChatLine = { seq, at, ch: tag.ch, text };
  if (tag.who) line.who = tag.who;
  if (tag.mine) line.mine = true;
  if (tag.said) line.said = tag.said;
  if (aid !== undefined) line.aid = aid;
  const logs: Record<string, readonly ChatLine[]> = { ...state.logs, [bucket]: [...log, line].slice(-CHAT_MAX_LINES) };
  let people = state.people;
  if (tag.ch === "telepath" && tag.who) {
    const key = tag.who.toLowerCase();
    const known = people.find((p) => p.key === key);
    if (!known) people = [...people, { key, name: tag.who, open: true }];
    // A tab the player opened by hand takes the game's spelling of the name once a line names them (chat-fixed-channel-tabs).
    else if (!known.open || known.name !== tag.who) people = people.map((p) => (p.key === key ? { ...p, name: tag.who!, open: true } : p));
    if (people.length > CHAT_MAX_PEOPLE) {
      const drop = people.find((p) => !p.open && p.key !== key) ?? people.find((p) => p.key !== key)!;
      people = people.filter((p) => p !== drop);
      delete logs[`@${drop.key}`];
    }
  }
  const tabbed = bucket !== "telepath";
  const lights = tabbed && !tag.mine && !state.muted.includes(bucket) && viewing !== bucket && viewing !== "all";
  const unread = lights ? { ...state.unread, [bucket]: (state.unread[bucket] ?? 0) + 1 } : state.unread;
  const channel = tag.ch === "broadcast" && tag.chan !== undefined ? tag.chan : state.channel;
  const dropped = Object.keys(state.logs).filter((k) => !(k in logs));
  const cleanUnread = dropped.length ? Object.fromEntries(Object.entries(unread).filter(([k]) => !dropped.includes(k))) : unread;
  return { ...state, seq, logs, people, unread: cleanUnread, channel };
}

/** The tab is on screen in the pane: its count clears (All clears nothing: the counts belong to their own tabs). */
export function viewTab(state: ChatState, tab: TabId): ChatState {
  const next = state.tab === tab ? state : { ...state, tab };
  if (tab === "all" || !next.unread[tab]) return next;
  const { [tab]: _seen, ...unread } = next.unread;
  return { ...next, unread };
}

/** Mutes or unmutes a tab (not All). A muted tab gets no count, and its lines leave All. */
export function toggleMute(state: ChatState, tab: TabId): ChatState {
  if (tab === "all") return state;
  if (state.muted.includes(tab)) return { ...state, muted: state.muted.filter((t) => t !== tab) };
  const { [tab]: _gone, ...unread } = state.unread;
  return { ...state, muted: [...state.muted, tab], unread };
}

/**
 * The name the tab strip's + takes, cleaned, or null when it is not one name: letters only, as a character name is (the
 * game's own `/name` telepath answers who is or isn't on; the client never checks the roster).
 */
export function personName(typed: string): string | null {
  const name = typed.trim().replace(/^\//, "");
  return /^[A-Za-z]{1,30}$/.test(name) ? name : null;
}

/**
 * Opens a person's tab by hand (the tab strip's +, owner s641): a new person goes last, a closed one opens again with its lines;
 * the pane shows it. Past `CHAT_MAX_PEOPLE` the oldest closed person (and their lines) goes, as for a telepath that arrives.
 */
export function openPerson(state: ChatState, typed: string): ChatState {
  const name = personName(typed);
  if (!name) return state;
  const key = name.toLowerCase();
  const tab: TabId = `@${key}`;
  const known = state.people.find((p) => p.key === key);
  let people = known ? state.people.map((p) => (p.key === key ? { ...p, open: true } : p)) : [...state.people, { key, name, open: true }];
  let logs = state.logs;
  let unread = state.unread;
  if (people.length > CHAT_MAX_PEOPLE) {
    const drop = people.find((p) => !p.open && p.key !== key) ?? people.find((p) => p.key !== key)!;
    people = people.filter((p) => p !== drop);
    const { [`@${drop.key}`]: _gone, ...rest } = logs;
    logs = rest;
    const { [`@${drop.key}`]: _count, ...left } = unread;
    unread = left;
  }
  return viewTab({ ...state, people, logs, unread }, tab);
}

/** Closes a person's tab (its lines stay in All); the pane goes back to All when it was on screen. */
export function closePerson(state: ChatState, tab: TabId): ChatState {
  if (!isPersonTab(tab)) return state;
  const key = tab.slice(1);
  const { [tab]: _gone, ...unread } = state.unread;
  return {
    ...state,
    people: state.people.map((p) => (p.key === key ? { ...p, open: false } : p)),
    unread,
    tab: state.tab === tab ? "all" : state.tab,
  };
}

export function setChannel(state: ChatState, channel: number): ChatState {
  return state.channel === channel ? state : { ...state, channel };
}

/** JOIN's line from the login set (originals role `channelJoined`), its number captured; null while not sent. */
const joinedRe = fromOriginals((): RegExp | null => {
  const l = roleLine("channelJoined")?.trim();
  return l ? new RegExp(`^\\s*${formatToRegExp(l).replace("(-?\\d+)", "(\\d{1,3})")}\\s*$`) : null;
});

/** SET's broadcast-channel row (role `broadcastChannel`). */
const channelRowRe = fromOriginals((): RegExp | null => {
  const l = roleLine("broadcastChannel")?.trim();
  return l ? new RegExp(`^\\s*${formatToRegExp(l).replace("(-?\\d+)", "(\\d{1,3})")}\\s*$`) : null;
});

/**
 * The broadcast channel a plain game line tells the player: the joined-channel line (JOIN; engine commands/chat.ts
 * `joinChannel`) or the SET listing's broadcast-channel row (engine commands/prefs.ts). Anchored, so a player
 * who says those words is not taken for the game.
 */
export function channelFromLine(line: string): number | null {
  const m = joinedRe()?.exec(line) ?? channelRowRe()?.exec(line);
  if (!m) return null;
  const n = Number(m[1]);
  return n >= 0 && n <= 255 ? n : null;
}

/**
 * The command a tab's send box types for the player, or null when it cannot send. Each is a vanilla command the player could
 * type (engine commands/command-table.ts): `.text` says it to the room (server.ts `handleSay`; All sends to Room), `gos`,
 * `auc`, `bg` (BROADGANG), `'text` broadcasts on the current channel (the shortcut keeps the text whole), `/Name text`
 * telepaths. Broadcast needs a known channel: on channel 0 vanilla speaks `'text` to the room. Sysop is read only.
 */
export function sendCommandFor(state: ChatState, tab: TabId, typed: string): string | null {
  const text = typed.trim();
  if (!text) return null;
  if (tab === "all" || tab === "room") return `.${text}`;
  if (tab === "gossip") return `gos ${text}`;
  if (tab === "auction") return `auc ${text}`;
  if (tab === "gang") return `bg ${text}`;
  if (tab === "broadcast") return (state.channel ?? 0) > 0 ? `'${text}` : null;
  if (isPersonTab(tab)) return `/${tabLabel(state, tab)} ${text}`;
  return null;
}

/** What the send box shows before the typed text: the command it will type. */
export function sendPrefix(state: ChatState, tab: TabId): string {
  if (tab === "all" || tab === "room") return ".";
  if (tab === "gossip") return "gos";
  if (tab === "auction") return "auc";
  if (tab === "gang") return "bg";
  if (tab === "broadcast") return "'";
  if (isPersonTab(tab)) return `/${tabLabel(state, tab)}`;
  return "";
}

/** A tab whose box cannot send: Sysop is read only, and Broadcast needs a channel. */
export function sendBlocked(state: ChatState, tab: TabId): boolean {
  return tab === "sysop" || (tab === "broadcast" && !((state.channel ?? 0) > 0));
}

/**
 * The plain line shown where the box would be when it cannot send (owner s803): guidance for Broadcast before a channel is
 * joined; null on Sysop, where nothing stands in the box's place.
 */
export function sendHint(state: ChatState, tab: TabId): string | null {
  if (tab === "broadcast" && !((state.channel ?? 0) > 0)) return "Join a channel first: type join and a number, 1 to 255";
  return null;
}

/** The send box's placeholder. */
export function sendPlaceholder(state: ChatState, tab: TabId): string {
  if (tab === "gossip") return "Gossip to everyone";
  if (tab === "auction") return "Auction to everyone";
  if (tab === "gang") return "Talk to your gang";
  if (tab === "broadcast") return `Talk on channel ${state.channel ?? 0}`;
  if (isPersonTab(tab)) return `Telepath ${tabLabel(state, tab)}`;
  return "Say to the room";
}

/** A line's channel in plain words, for a report. */
export function channelName(line: ChatLine): string {
  if (line.ch === "telepath") return line.who ? `Telepath with ${line.who}` : "Telepath";
  return LABELS[line.ch];
}

/** The text a "Report a player" request starts with when the player reports a chat line: the line, its channel and time. */
export function reportText(line: ChatLine, when: string): string {
  return `Reported chat line\nChannel: ${channelName(line)}\nWhen: ${when}\nLine: ${line.text}\n\n`;
}

/* Browser storage: per account and character, in this browser (guarded like the layout's, layout/saved.ts). */

export const chatKey = (account: string, character: string) => `lazarusmud.chat.${account}.${character.toLowerCase()}`;

const isLine = (v: unknown): v is ChatLine => {
  const l = v as ChatLine;
  return !!l && typeof l === "object" && typeof l.seq === "number" && typeof l.at === "number" && typeof l.text === "string" && typeof l.ch === "string";
};

/** A stored value, checked; the empty state when it is missing or does not parse. */
export function validateChat(raw: unknown): ChatState {
  if (!raw || typeof raw !== "object") return EMPTY_CHAT;
  const v = raw as Record<string, unknown>;
  if (v.version !== 1 || !v.logs || typeof v.logs !== "object") return EMPTY_CHAT;
  const logs: Record<string, ChatLine[]> = {};
  for (const [k, lines] of Object.entries(v.logs as Record<string, unknown>)) {
    if (Array.isArray(lines)) logs[k] = lines.filter(isLine).slice(-CHAT_MAX_LINES);
  }
  const people = Array.isArray(v.people)
    ? (v.people as ChatPerson[]).filter((p) => p && typeof p.key === "string" && typeof p.name === "string").map((p) => ({ key: p.key, name: p.name, open: p.open !== false }))
    : [];
  const unread: Record<string, number> = {};
  if (v.unread && typeof v.unread === "object")
    for (const [k, n] of Object.entries(v.unread as Record<string, unknown>)) if (typeof n === "number" && n > 0) unread[k] = Math.floor(n);
  const muted = Array.isArray(v.muted) ? (v.muted as unknown[]).filter((t): t is string => typeof t === "string") : [];
  const channel = typeof v.channel === "number" && v.channel >= 0 && v.channel <= 255 ? v.channel : null;
  const maxSeq = Math.max(0, ...Object.values(logs).flatMap((ls) => ls.map((l) => l.seq)));
  const seq = typeof v.seq === "number" ? Math.max(v.seq, maxSeq) : maxSeq;
  const state: ChatState = { version: 1, seq, logs, people, unread, muted, channel, tab: "all" };
  const tab = typeof v.tab === "string" ? (v.tab as TabId) : "all";
  return { ...state, tab: visibleTabs(state, true).includes(tab) ? tab : "all" };
}

export function loadChat(account: string | null, character: string, storage: () => Storage = () => localStorage): ChatState {
  if (!account || !character) return EMPTY_CHAT;
  try {
    const raw = storage().getItem(chatKey(account, character));
    return raw === null ? EMPTY_CHAT : validateChat(JSON.parse(raw));
  } catch {
    return EMPTY_CHAT;
  }
}

/** Saves the chat; a full store keeps the latest 100 lines a tab; any other failure keeps the in-memory copy only. */
export function saveChat(account: string | null, character: string, state: ChatState, storage: () => Storage = () => localStorage): void {
  if (!account || !character) return;
  const key = chatKey(account, character);
  try {
    storage().setItem(key, JSON.stringify(state));
  } catch {
    try {
      const logs = Object.fromEntries(Object.entries(state.logs).map(([k, ls]) => [k, ls.slice(-100)]));
      storage().setItem(key, JSON.stringify({ ...state, logs }));
    } catch {
      // Private mode, blocked site data or a full quota: the pane keeps its lines until the page goes.
    }
  }
}

/** Forgets a character's chat (a new character took the name). */
export function clearChat(account: string | null, character: string, storage: () => Storage = () => localStorage): void {
  if (!account || !character) return;
  try {
    storage().removeItem(chatKey(account, character));
    storage().removeItem(chatSeenKey(account, character));
  } catch {
    // As above.
  }
}

/**
 * A new play session starts empty (owner s433): a gap of more than this since the character was last connected on this
 * device clears its lines, counts and person tabs. Fixed, not a setting.
 */
export const CHAT_SESSION_GAP = 30 * 60_000;
/** How often the device notes the time while the character is connected (and once more when the page goes). */
export const CHAT_SEEN_EVERY = 5_000;

/** The pane emptied for a new session, or by Clear: no lines, counts or person tabs. Mutes and the channel stay. */
export function freshChat(state: ChatState): ChatState {
  const next: ChatState = { ...EMPTY_CHAT, seq: state.seq, muted: state.muted, channel: state.channel };
  return { ...next, tab: visibleTabs(next, true).includes(state.tab) ? state.tab : "all" };
}

/** The last session ended more than `CHAT_SESSION_GAP` ago (never when no time was noted). */
export function sessionOver(lastSeen: number | null, now: number): boolean {
  return lastSeen !== null && now - lastSeen > CHAT_SESSION_GAP;
}

export const chatSeenKey = (account: string, character: string) => `lazarusmud.chat-seen.${account}.${character.toLowerCase()}`;

export function loadSeen(account: string | null, character: string, storage: () => Storage = () => localStorage): number | null {
  if (!account || !character) return null;
  try {
    const n = Number(storage().getItem(chatSeenKey(account, character)));
    return Number.isFinite(n) && n > 0 ? n : null;
  } catch {
    return null;
  }
}

export function saveSeen(account: string | null, character: string, at: number, storage: () => Storage = () => localStorage): void {
  if (!account || !character) return;
  try {
    storage().setItem(chatSeenKey(account, character), String(at));
  } catch {
    // Blocked storage: no session gap is noted, so nothing is cleared by one.
  }
}

/** The stored chat, emptied first when the last session on this device ended more than 30 minutes before `now`. */
export function loadSession(account: string | null, character: string, now: number, storage: () => Storage = () => localStorage): ChatState {
  const stored = loadChat(account, character, storage);
  return sessionOver(loadSeen(account, character, storage), now) ? freshChat(stored) : stored;
}

/** Lines that arrived before the character's name was known, added on top of its stored chat. */
export function mergePending(stored: ChatState, pending: ChatState): ChatState {
  const lines = Object.values(pending.logs).flat().sort((a, b) => a.seq - b.seq);
  let next = { ...stored, channel: pending.channel ?? stored.channel };
  for (const l of lines) {
    const tag: ChatTag = { ch: l.ch, ...(l.who ? { who: l.who } : {}), ...(l.mine ? { mine: true as const } : {}), ...(l.said ? { said: l.said } : {}) };
    next = addLine(next, tag, l.text, l.at, null, l.aid);
  }
  return next;
}

/** A fresh chat with only the lines of `state` after `seq` (a world reset: what was kept before belongs to another character). */
export function linesAfter(state: ChatState, seq: number): ChatState {
  const logs = Object.fromEntries(Object.entries(state.logs).map(([tab, lines]) => [tab, lines.filter((l) => l.seq > seq)]));
  return mergePending(EMPTY_CHAT, { ...EMPTY_CHAT, logs });
}

const pad2 = (n: number) => String(n).padStart(2, "0");

/** Local 24-hour "21:41" for a line's `at` (the viewer's own time zone; owner s643, SYS-platform-beta/chat-line-timestamps). */
export function lineTime(at: number): string {
  const d = new Date(at);
  return `${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
}

/** Local 24-hour "21:41:07", the seconds shown on hover. */
export function lineTimeSeconds(at: number): string {
  return `${lineTime(at)}:${pad2(new Date(at).getSeconds())}`;
}

/** Whether line `i` of a view prints its time: the first line, and any line whose minute differs from the one above it. */
export function showsTime(lines: readonly ChatLine[], i: number): boolean {
  return i === 0 || Math.floor(lines[i]!.at / 60000) !== Math.floor(lines[i - 1]!.at / 60000);
}

/** A line's text cut around the speaker's name (owner s643: semi-bold names), or null when no bold applies: your own line,
 *  no `who`, or the name is not in the text. The three parts always join back to exactly `text`. */
export function splitWho(line: Pick<ChatLine, "text" | "who" | "mine">): [string, string, string] | null {
  if (line.mine || !line.who) return null;
  const i = line.text.indexOf(line.who);
  return i < 0 ? null : [line.text.slice(0, i), line.who, line.text.slice(i + line.who.length)];
}
