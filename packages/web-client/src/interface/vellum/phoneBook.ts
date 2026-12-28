import type { GameState } from "@lazarus/automation/model/stream/game-state";
import { isPhoneLandscape } from "../../layout/phone.js";
import { shownLeaves, type LeafId } from "./vellum.js";

/**
 * SYS-platform-beta/vellum-phone-layout (owner picks 1, 3, 4; designer's mockup docs/local/vellum-v/phone): the book on a phone
 * held upright, "Text first". A head (the room name, the menu), a row of index tabs, the game text, and a fixed foot (Hits/Mana,
 * Exp, the command line, the exits with the Bar key, the six big keys). A tab slides its leaf up over the text, keeping the newest
 * lines in view; the open tab again (or Close) gives the text back. The pure half; VellumPhone.tsx draws it.
 */

/** A phone tab: one of the book's leaves, or Chat (the phone's Chat is a tab with a dot, not a dock). */
export type PhoneLeafId = LeafId | "chat";

/**
 * SYS-platform-beta/vellum-phone-landscape (owner s811 pick 3, "Both thumbs"): the book takes every phone. Upright it is the one
 * page above; held sideways the tabs run down a strip on the left, the Hits/Mana box, the keys and the exits down a strip on the
 * right, and the game text keeps its 80 columns between them (no head row: the room name sits in the command line).
 */
export type PhoneShape = "upright" | "sideways";
export const phoneShape = (width: number, height: number): PhoneShape => (isPhoneLandscape(width, height) ? "sideways" : "upright");

/** The left strip's width (the tabs, icons only), before the safe-area margin is added. */
// cap: owner s811 pick 3 ("Both thumbs", V's picks page): 44 px tabs without names
export const SIDE_TABS_PX = 44;
/** The right strip's width (Hits/Mana, the keys two by two, the exits), before the safe-area margin is added. */
// cap: owner s811 pick 3 ("Both thumbs", V's picks page): a 100 px strip of keys
export const SIDE_KEYS_PX = 100;

/**
 * The terminal's text upright re-wraps at 13 px (PHONE_TEXT_PX); sideways it shows the game's 80 columns at the biggest letter
 * that fits, as on a computer (Terminal.tsx `fit`), so the book's computer size is its ceiling there and SIDEWAYS_TEXT_FLOOR_PX
 * its floor (a smaller phone re-wraps to fewer columns).
 */
export const bookTextUpright = (phone: boolean, width: number, height: number): boolean => phone && phoneShape(width, height) === "upright";

/** How long a finger rests on a sideways tab before its name shows (the tabs there carry only their icon). */
// cap: internal same hold as PEEK_MS in interface/ActionBars.tsx and HOLD_MS in interface/dragFill.ts
export const TAB_NAME_HOLD_MS = 500;

/**
 * The phone's tabs, left to right: the book's leaves (Manual and Settings are in the head's menu), then Chat while the
 * player has Chat on. Spell Book and Party follow the book's rules (shownLeaves).
 */
export function phoneLeaves(state: Pick<GameState, "spells">, party: boolean, chat: boolean, debug = false): { id: PhoneLeafId; name: string }[] {
  const book = shownLeaves(state, party, debug);
  return chat ? [...book, { id: "chat", name: "Chat" }] : book;
}

/** A tab tapped: its leaf slides up, or, already open, goes back down and the text returns. */
export const tapLeaf = (open: PhoneLeafId | null, id: PhoneLeafId): PhoneLeafId | null => (open === id ? null : id);

/** The Chat tab's dot: chat arrived unread while Chat is not the open leaf. */
export const chatDot = (unread: number, open: PhoneLeafId | null): boolean => unread > 0 && open !== "chat";

/** The newest lines of game text kept in view above an open leaf (owner pick 1, "Text first"). */
// cap: owner 2026-12-10 vellum-phone-layout pick 1: the newest 3 lines stay above a leaf
export const PEEK_LINES = 3;

/** The terminal's text size on a phone upright: 45 columns at 390 px wide, 43 at 375 (client-ui-spec §7.4.1 item 2). */
// cap: source mmud/docs/client-ui-spec.md §7.4.1 item 2: 13 px text that re-wraps at the phone's width
export const PHONE_TEXT_PX = 13;

/**
 * The book's smallest letter on a phone held sideways: where 80 columns would need less, the text re-wraps to fewer columns, as it
 * does upright (about 70 columns on a 667 x 375 phone).
 */
// cap: main s812 (vellum-phone-landscape open point b): the book's 12 px floor holds sideways; the text re-wraps below it
export const SIDEWAYS_TEXT_FLOOR_PX = 12;

/**
 * The text box's height while a leaf is open: `PEEK_LINES` rows of the terminal at its row height, plus the box's padding. The row
 * height is xterm's own measure when it has one; else the font's line box (Plex Mono draws a 13 px row about 1.3 high).
 */
// cap: measured vellum-phone shots: IBM Plex Mono at 13 px gives xterm a 17 px row (vellum-phone shots, Chromium)
const ROW_EM = 1.3;
export function peekHeight(rowPx: number | null, pad: number, font = PHONE_TEXT_PX): number {
  const row = rowPx && rowPx > 0 ? rowPx : Math.ceil(font * ROW_EM);
  return PEEK_LINES * row + pad;
}
