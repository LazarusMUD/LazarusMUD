import { INTERFACES, SIZES, type Iface, type Size } from "./parityMatrix.js";

/**
 * SYS-platform-beta/client-parity-matrix: every player screen the fixture can draw, and the states it is compared in. A new
 * fixture screen must be listed here or in `NOT_COMPARED` with its reason: `parityMatrix.test.ts` reads the fixture and fails
 * on one that is in neither.
 */
export interface ScreenDef {
  id: string;
  /** Its fixture params. */
  q: string;
  states: readonly string[];
  /** Drawn in this interface only. */
  only?: Iface;
  /** The sizes it is walked at; every size when absent. */
  sizes?: readonly Size[];
  /** One page whatever the interface: walked in Original alone, with nothing to compare across interfaces. */
  onePage?: true;
  /** The screen opens over the game, so only what is inside its dialog counts (a phone covers the game, a computer may not). */
  dialog?: true;
  /** The screen is one part of the page, placed differently in each interface: only what is inside this selector counts. */
  part?: string;
  /** Each one is tapped once in each view that shows it, to reach what only a tap (or the mouse over it) shows. */
  tap?: string;
}

const one = (q: string): Pick<ScreenDef, "q" | "states"> => ({ q, states: ["solo"] });
// Outside the game a tablet draws the phone's page or the computer's: its walk never had a control or a fact of its own (s889).
const NO_TABLET = ["phone", "computer"] as const;
const outside = (id: string): ScreenDef => ({ id, ...one(`screen=${id}`), sizes: NO_TABLET });
const over = (id: string, q = `screen=${id}`): ScreenDef => ({ id, ...one(q), dialog: true });
const lazarus = (id: string, q: string, states: readonly string[] = ["solo"]): ScreenDef => ({ id, q, states, only: "lazarus" });

export const SCREENS: readonly ScreenDef[] = [
  // The game: nobody and nothing here, alone, a full room, a party.
  { id: "play", q: "", states: ["empty", "solo", "crowd", "party5"] },
  // A player who put Original's Actions panel in an order of their own, so its buttons moved onto the Lazarus bars.
  { id: "play-arranged", ...one("bars=moveover-arranged") },
  // Chat: Original's window (a drawer on a phone), the Lazarus book's own page; the same tabs, lines and send row.
  // the phone book's Hide is in its leaf's head, above the chat itself (VellumPhone.tsx)
  { id: "chat", ...one("chat=open"), part: ".chat-win, .chat-drawer, .chat-dock, .chat-send, .vlp-leaf:has(.chat-dock) > .vlp-leafhead", tap: ".chat-line:not([data-mine]) .tx" },
  // Over the game.
  over("travel"), over("trip-confirm"), over("trip-map", "screen=trip-map&lethal=1"), over("step-back-ask", "screen=step-back-ask&lethal=1&around=1"), over("lost-ask", "screen=lost-ask&deadly=1"), over("saved-path"), over("still-there"), over("loop-confirm"), over("automation"), over("settings-window"),
  over("death"), over("contact-sysop"), over("bug"), over("welcome"), over("tour"),
  over("characters", "cpanel=1"), over("game-help", "gamehelp="), over("manual", "manual="),
  ...["ask", "signout", "run", "progress", "signout-progress"].map((l) => over(`leave-${l}`, `leave=${l}`)),
  // Lazarus's own screens; Original reads the same things in the terminal.
  lazarus("pack", "lzscreen=pack"), lazarus("stat-sheet", "lzscreen=stats"),
  lazarus("spell-book", "lzscreen=spells", ["solo", "spells30"]), lazarus("spell-book-empty", "lzscreen=spells&spellbook=empty"),
  lazarus("shop", "lzscreen=shop&leaf=shop"), // the Shop tab (its key opens the same tab, lazarus-buy-sell-parity gap 5)
  lazarus("training-hall", "lzscreen=training&leaf=shop&said=1"), // the Shop tab's Training page (lazarus-training-panel)
  lazarus("bank", "lzscreen=bank"), lazarus("bank-away", "lzscreen=bank&bankaway=1"),
  // Before and between games: sign in, the character list (none, some, many) and what it opens, making and training a character.
  ...["login", "login-recover", "login-recover-code", "wizard"].map((id): ScreenDef => ({ ...outside(id), onePage: true })),
  ...["lobby", "picker", "picker-full", "picker-realm", "picker-gangs", "picker-who", "picker-help",
    "picker-error", "picker-account", "picker-reset", "picker-deleting", "picker-contact", "connecting", "stats", "train"].map(outside),
  { ...over("picker-recovery"), sizes: NO_TABLET },
];

/** The interface and size pairs a screen has a cell for: what the walk records and what the compare step reads. */
export const cellsOf = (s: ScreenDef): { iface: Iface; size: Size }[] =>
  INTERFACES.filter((i) => !s.onePage || i === "original").flatMap((iface) => (s.sizes ?? (Object.keys(SIZES) as Size[])).map((size) => ({ iface, size })));

/** Fixture screens left out, and why. */
export const NOT_COMPARED: Readonly<Record<string, string>> = {
  settings: "the menu's Settings panel: walked from the play screen's own menu",
  form: "the old server's typed form: the wizard replaced it (D-002)",
  "deaths-characters": "the Characters panel with its Deaths section open: the panel is `characters`",
  "1": "a stand-in body that shows the screen frame",
  leaves: "the pack, sheet and shop behind the book's leaves, each compared as its own screen",
};
