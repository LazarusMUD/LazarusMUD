/**
 * Saved SET preferences (SYS-preferences/toggles). The DLL keeps these as bits in the player record:
 * +0x6ed word (follow 0x01, interrupt 0x02, receive 0x08, warn 0x10, telepath 0x20, responses 0x100,
 * keep 0x400, style 0x800), +0x7b7 word (entrances 0x01, gossip 0x02, auction 0x04, gang 0x08), bytes
 * +0x6d2 paging, +0x6ec/+0x6ef/+0x6f0 max pages/gossip/auction, +0x70b messages level, +0x7b4 palette,
 * +0x5e8 broadcast channel, +0x5ea talk speed, +0x5eb statline mode (`_CMD_SET`).
 * The engine stores each as a named Player field; this module owns their `_CREATE_PLAYER` defaults and
 * the DB packing (`players.pref_bits` etc., data/database.ts).
 */
import type { Player } from "../types/player.js";
import type { ChatTag } from "@lazarus/protocol/messages";
import { dllLine } from "../originals/text.js";

/** `_CREATE_PLAYER` defaults: paging Ok, maxpages/maxgossip/maxauction 3, 6ed = 0x10|0x400, palette 0, messages 0. */
export const PREF_DEFAULTS = {
  pagingOk: true,
  maxPages: 3,
  maxGossip: 3,
  maxAuction: 3,
  followBlind: false,
  pvpInterrupt: false,
  refuseGifts: false,
  telepathBlocked: false,
  briefResponses: false,
  keepExp: true,
  technicalStyle: false,
  entrancesBlocked: false,
  gangOnlineOnly: false,
  messageLevel: 0,
  palette: 0,
  broadcastChannel: 0,
} as const;

/** The `+0x70b` messages levels: 0 High (everything), 0x0a Medium, 0x14 Low. */
export const MESSAGES_HIGH = 0;
export const MESSAGES_MEDIUM = 0x0a;
export const MESSAGES_LOW = 0x14;

type BitField =
  | "pagingOk" | "followBlind" | "pvpInterrupt" | "refuseGifts" | "telepathBlocked"
  | "briefResponses" | "keepExp" | "technicalStyle" | "entrancesBlocked" | "gangOnlineOnly";

/** Bit positions of `players.pref_bits` (an engine packing, not the DLL's). Bit 10 is `talkFast`. */
const BITS: readonly BitField[] = [
  "pagingOk", "followBlind", "pvpInterrupt", "refuseGifts", "telepathBlocked",
  "briefResponses", "keepExp", "technicalStyle", "entrancesBlocked", "gangOnlineOnly",
];
const TALK_FAST_BIT = 1 << BITS.length;

/** `pref_bits` for a player (an unset optional field reads its creation default). */
export function prefBits(p: Pick<Player, BitField | "talkFast">): number {
  let bits = p.talkFast ? TALK_FAST_BIT : 0;
  BITS.forEach((f, i) => {
    if (p[f] ?? PREF_DEFAULTS[f]) bits |= 1 << i;
  });
  return bits;
}

/** `pref_bits` of a fresh character (the column default). */
export const DEFAULT_PREF_BITS = prefBits({ ...PREF_DEFAULTS, talkFast: true });

export function prefFieldsFromBits(bits: number): Pick<Player, BitField | "talkFast"> {
  const out = { talkFast: (bits & TALK_FAST_BIT) !== 0 } as Record<string, boolean>;
  BITS.forEach((f, i) => {
    out[f] = (bits & (1 << i)) !== 0;
  });
  return out as unknown as Pick<Player, BitField | "talkFast">;
}

/**
 * `_LOAD_PLAYER`: a zero maxpages/maxgossip/maxauction byte is replaced at login by
 * (an MCV option; the re-analyst's reading of its value is 1 — SYS-preferences/toggles).
 */
export function loadMax(v: number | null | undefined): number {
  const n = v ?? PREF_DEFAULTS.maxPages;
  return n === 0 ? 1 : n & 0xff;
}

/**
 * `_TELL_GAME(skipUser, 1,...)` (mask 1): a recipient whose `+0x7b7 & 1` (SET ENTRANCES OFF) is set
 * does not receive, or. Masks 2 and 4
 * are gossip/auction (gossipOff/auctionOff, plus the per-recipient quota in commands/chat.ts).
 */
export function hearsEntrances(p: Pick<Player, "entrancesBlocked">): boolean {
  return !(p.entrancesBlocked ?? PREF_DEFAULTS.entrancesBlocked);
}

/**
 * SET RESPONSES BRIEF (`+0x6ee & 1`, `_EXECUTE_INPUT`): the speaker's own echo of speech or a yell is
 * (`_EXECUTE_INPUT` selector) instead of `You say "…"` / `You yell "…"`.
 * Under the same colour prefix as the full echo. Hearers' lines and are unchanged.
 */

/** The speaker's echo line: the brief form when the speaker set RESPONSES BRIEF, else `full`. */
export function speakerEcho(p: Pick<Player, "briefResponses">, full: string): string {
  return p.briefResponses ? dllLine("11b0:1e9") : full;
}

/** The chat pane's tag on the speaker's echo (SYS-platform-beta/client-chat-pane): hides the words, so `said` carries them. */
export function speakerEchoTag(p: Pick<Player, "briefResponses">, said: string): ChatTag {
  return p.briefResponses ? { ch: "room", mine: true, said } : { ch: "room", mine: true };
}

/** `_TELL_ROOM` message levels. Level 0 (the default for every other line) is always heard. */
export const ROOM_LEVEL_MEDIUM = 0x0a;
export const ROOM_LEVEL_LOW = 0x14;

/**
 * `_TELL_ROOM`'s per-recipient SET MESSAGES filter: `level == 0 || (level < 0xb && 70b < 0xb) ||
 * (level < 0x15 && 70b == 0)`. A level-10 line is hidden only from Low (0x14) listeners; a level-20 line is heard only
 * by High (0). The filter has no actor exemption (`tell_room` tests only the two except slots): an actor the call
 * does not exclude is filtered like any listener. Every vanilla site with a level excludes the actor, so the exemption never showed.
 * (`_TELL_USER` text to the actor is not a room line and never reaches this.)
 */
export function hearsRoomLine(p: Pick<Player, "messageLevel" | "blind">, level: number, sightOnly = false): boolean {
  // `tell_blind` TRB_SIGHT: a listener with ST_BLIND (ability 107) is skipped, the line describes something seen
  if (sightOnly && p.blind) return false;
  const mine = p.messageLevel ?? PREF_DEFAULTS.messageLevel;
  return level === 0 || (level < 0xb && mine < 0xb) || (level < 0x15 && mine === 0);
}
