import type { GameState, KnownSpell } from "@lazarus/automation/model/stream/game-state";
import { DEFAULT_BARS, keyedBar, MAX_SLOTS, type BarSlot, type Bars } from "../bars.js";
import { ACTIONS, type Capability } from "@lazarus/automation/model/actions/catalog";
import { SCREEN_OF } from "../moveOver.js";
import { showPoolBar } from "../../capabilities.js";

/**
 * SYS-platform-beta/vellum-shell (owner s761 greenlight, s765 calls; detail docs/streams/ui-study-vellum-greenlight.md): the
 * Vellum book. Since vellum-retire-15 slice 2 (U s800) it is the Lazarus interface: Interface "Lazarus" shows the book on a desktop
 * and an upright phone; a phone held sideways keeps the phone screen (main s794 pick a). The bars, keys, verb ring and screens are
 * the ones Lazarus always had, laid out as an open book.
 *
 * The pure half: saved preferences, the starter bar, the index tabs and the Spell Book tab's rules. Client only (ADR-0021):
 * the book restyles what the game printed and never shows what it didn't.
 */

export interface VellumPrefs {
  /** Pages (lazarus-dark-looks, owner 2026-12-20): how the book's pages look. Light by default, no automatic pick (owner s765). */
  pages: Pages;
  /** The Margin (vellum-margin-off, owner s820): Off (no column), Marks (default, today's look) or Marks and Damage (the old
   *  "Damage in the Margin" switch; concern 4, owner s765: figures off by default, "going to get noisy quickly"). */
  margin: MarginShows;
  /** What the Place leaf's frame holds (vellum-picture-map-switch, mockup 6b): the room's picture or the map; picture first. */
  placeShows: PlaceShows;
  /** The book's divider between the open tab and Chat (owner s805 D1): Chat's share of the right page's split, 0-1; null = the
   *  default height. Kept as a share, not pixels, so one account's setting fits every screen it plays on. */
  chatShare: number | null;
  /** Chat put away on the computer book (lazarus-chat-quick-hide): the dock's Hide, as Original's window has; the Chat stamp in
   *  the page head, with the new-line count, brings it back. Saved, as Original's hidden window is. */
  chatHidden: boolean;
}

export type PlaceShows = "picture" | "map";

/** The book's page looks: Light (the paper), Slate (slate blue, the Dark Mode of s767) and Dark (near-black, grey accent). */
export type Pages = "light" | "slate" | "dark";

/** The Pages setting's choices, in the Settings window's order (names: client-style-guide glossary "Pages"). */
export const PAGES_CHOICES: readonly { id: Pages; name: string }[] = [
  { id: "light", name: "Light" },
  { id: "slate", name: "Slate" },
  { id: "dark", name: "Dark" },
];

/** A saved Pages: the choice when it is one we know; else the old Dark Mode switch (`dark: true` = Dark, the new look); else Light. */
export function pagesOf(raw: { pages?: unknown; dark?: unknown }): Pages {
  if (raw.pages === "light" || raw.pages === "slate" || raw.pages === "dark") return raw.pages;
  return raw.dark === true ? "dark" : "light";
}

/** Slate and Dark are both darkened pages: light inks, chalk art (one rule set, two token sets in vellum.css). */
export const darkened = (pages: Pages): boolean => pages !== "light";

/** What a Pages choice writes on the book's stage as `data-dark`: nothing on Light, else its own name (vellum.css token sets). */
export const stageDark = (pages: Pages): "slate" | "dark" | undefined => (pages === "light" ? undefined : pages);

/** What the margin beside the game text shows: nothing (no column at all), its marks, or its marks and the damage figures. */
export type MarginShows = "off" | "marks" | "damage";

/** The Margin setting's choices, in the Settings window's order (names: client-style-guide glossary "Margin"). */
export const MARGIN_CHOICES: readonly { id: MarginShows; name: string }[] = [
  { id: "off", name: "Off" },
  { id: "marks", name: "Marks" },
  { id: "damage", name: "Marks and Damage" },
];

/** A saved Margin: the choice when it is one we know; else the old switch (`marginFigures: true` = Marks and Damage); else Marks. */
export function marginOf(raw: { margin?: unknown; marginFigures?: unknown }): MarginShows {
  if (raw.margin === "off" || raw.margin === "marks" || raw.margin === "damage") return raw.margin;
  return raw.marginFigures === true ? "damage" : "marks";
}

export const DEFAULT_VELLUM: VellumPrefs = { pages: "light", margin: "marks", placeShows: "picture", chatShare: null, chatHidden: false };

/**
 * The exit keys row by the command line (vellum-exitkeys-touch-only, owner s821): touch screens only (primary pointer coarse,
 * layout/useCoarsePointer.ts); there, while the Place tab's compass is out of sight (another tab, a screen, or Chat enlarged).
 */
export function exitKeysShown(at: { touch: boolean; placeOpen: boolean; big: boolean }): boolean {
  return at.touch && (!at.placeOpen || at.big);
}

export const vellumKey = (account: string) => `lazarusmud.vellum.${account}`;

/**
 * The account's saved preferences; the defaults when there are none or storage can't be read. A saved `on` (the preview switch
 * before vellum-retire-15 slice 2) is read and ignored, and dropped at the next save; a saved `marginFigures` (the switch before
 * vellum-margin-off) is read as the Margin choice (`marginOf`) and dropped the same way, as is a saved `dark` (the Dark Mode
 * switch before lazarus-dark-looks: `pagesOf`).
 */
export function loadVellum(account: string | null, storage: () => Storage = () => localStorage): VellumPrefs {
  if (!account) return DEFAULT_VELLUM;
  try {
    return vellumPrefsOf(JSON.parse(storage().getItem(vellumKey(account)) ?? "null"));
  } catch {
    return DEFAULT_VELLUM;
  }
}

/** Saved, bus or server JSON as preferences: the defaults for anything missing or not understood. */
export function vellumPrefsOf(v: unknown): VellumPrefs {
  if (!v || typeof v !== "object") return DEFAULT_VELLUM;
  const raw = v as Partial<VellumPrefs> & { marginFigures?: unknown; dark?: unknown };
  return {
    pages: pagesOf(raw),
    margin: marginOf(raw),
    placeShows: raw.placeShows === "map" ? "map" : "picture",
    chatShare: chatShareOf(raw.chatShare),
    chatHidden: raw.chatHidden === true,
  };
}

/** A saved divider share: a number inside 0-1, else null (the default height). The book clamps it to its minimums on screen. */
export function chatShareOf(v: unknown): number | null {
  return typeof v === "number" && Number.isFinite(v) && v > 0 && v < 1 ? Math.round(v * 1000) / 1000 : null;
}

export function saveVellum(account: string | null, prefs: VellumPrefs, storage: () => Storage = () => localStorage): void {
  if (!account) return;
  try {
    storage().setItem(vellumKey(account), JSON.stringify(prefs));
  } catch {
    // Private mode or a full quota: the choice holds for this page only.
  }
}

/**
 * The starter bar (concern 3, owner s765: "attack, bash, look, status, inventory, rest, those types of things"): commands every
 * class can use, minus the ones the book already gives a control of its own. Taken from the DLL command table
 * (`scripts/extract-command-table.py` -> command-table.json; handlers read in recovered), not from memory
 * - Kept (no class or ability gate in the handler): ATTACK (cmd_attack), BASH (cmd_bash: a door, or an all-out attack), LOOK,
 *   SEARCH (cmd_search), REST, GET (coins on the floor), BREAK (stops a fight).
 * - Dropped, the book has a control for it: STATUS (Character tab), INVENTORY (Character tab), EXPERIENCE (the Exp line), HEALTH
 *   (the Hits/Mana ribbon), SPELLS (Spell Book tab), PARTY (Party tab), MAP (Map tab), EXITS (the Place tab's exits), HELP (Manual).
 * - Left out, not for every class: SNEAK / HIDE (any class may type them, but the roll is the stealth chance, calc_hide_sneak_chance,
 *   and the catalog marks both `requires: "stealth"`), BACKSTAB, PICKLOCK, TRACK, MEDITATE (ability-gated), the martial-arts
 *   PUNCH / KICK / JUMPKICK.
 * Owner s767 pick A: these seven, as labelled. Spells are never added (owner s765).
 * Owner s816 ("add relevant keys (e.g., stealth-related stuff only if the race and/or class has stealth)"): `starterFor` adds
 * Original's Actions buttons that apply to the character, below.
 */
export const STARTER_KEYS: readonly BarSlot[] = [
  { kind: "action", label: "Attack", action: "attack" },
  { label: "Bash", line: "bash {target}" },
  { kind: "action", label: "Look", action: "look" },
  { kind: "action", label: "Search", action: "search" },
  { kind: "action", label: "Rest", action: "rest" },
  { kind: "action", label: "Get Coins", action: "getcoins" },
  { label: "Break", line: "break" },
];

/**
 * SYS-platform-beta/starter-keys-by-character (owner s816): the Original Actions buttons a new character's Lazarus bars start
 * with, beside the seven above. For everyone: Who, Stats, Inventory, Deposit All (Bar 2). With the engine's `stealth`
 * capability (ability 102 LightFooted or 103 Stealthy from the race or the class, net/capabilities.ts; the catalog's own
 * `requires: "stealth"`): Sneak, Hide and Backstab (Bar 1, after Bash). Backstab has no class gate in the game: outside a hide or
 * sneak it is an ordinary attack (_CMD_BACKSTAB, engine commands/specialAttack.ts), so it follows stealth too. Each key is the
 * catalog's (same line the Actions button sends); Inventory and Stats open their screens, as the move-over makes them.
 */
const STEALTH_KEYS = ["sneak", "hide", "backstab"] as const;
const EVERYONE_KEYS = ["who", "stats", "inventory", "depositall"] as const;
const catalogSlot = (id: string): BarSlot => {
  const def = ACTIONS.find((a) => a.id === id)!;
  const screen = SCREEN_OF[id];
  return screen ? { kind: "screen", label: def.label, screen } : { kind: "action", label: def.label, action: id };
};

/** Bar 1 and Bar 2 of a new character's starter keys, for these capabilities. */
export function starterFor(caps: readonly Capability[]): { bar1: BarSlot[]; bar2: BarSlot[] } {
  const stealth = caps.includes("stealth") ? STEALTH_KEYS.map(catalogSlot) : [];
  return { bar1: [STARTER_KEYS[0]!, STARTER_KEYS[1]!, ...stealth, ...STARTER_KEYS.slice(2)], bar2: EVERYONE_KEYS.map(catalogSlot) };
}

export const starterKey = (account: string, character: string) => `lazarusmud.vellum.starter.${account}.${character}`;

/** vellum-parity-leaves pick 3 A: the one-time note after the short bar's keys moved (kept until the player presses OK). */
export const shortBarNoteKey = (account: string, character: string) => `lazarusmud.vellum.shortbar.${account}.${character}`;
export interface ShortBarNote { moved: string[]; unplaced: number }

/** The note's words: what moved to Bar 2, and how many keys wait under Unplaced Keys. */
export function shortBarNoteText(n: ShortBarNote): string {
  const moved = n.moved.length ? `${n.moved.join(", ")} moved to Bar 2.` : "";
  const left = n.unplaced ? `${n.unplaced === 1 ? "One key" : `${n.unplaced} keys`} had no room: see Unplaced Keys in Edit Bars.` : "";
  return [moved, left].filter(Boolean).join(" ");
}

const emptyBar = (b: Bars["bars"][number]) => !b.vertical && b.slots.every((s) => s === null) && !b.pages?.some((pg) => pg.some((s) => s !== null));
const filled = (b: Bars["bars"][number], keys: readonly BarSlot[]) =>
  ({ ...b, slots: Array.from({ length: Math.max(b.slots.length, keys.length) }, (_, i) => keys[i] ?? null).slice(0, MAX_SLOTS), pages: undefined, page: undefined });

/**
 * The bars with the starter keys (`starterFor` the character's capabilities) in Bar 1, when Bar 1 is all empty and the bars have
 * been saved (so the move-over, which waits for the server's copy, has run); Bar 2's keys go in only if Bar 2 is empty too.
 * Returns null when nothing should change: the player's own keys always win.
 */
export function withStarter(bars: Bars, caps: readonly Capability[]): Bars | null {
  if (bars === DEFAULT_BARS) return null;
  const first = keyedBar(bars);
  if (!first || !emptyBar(first)) return null;
  const keys = starterFor(caps);
  const second = bars.bars.find((b) => b.id !== first.id && b.place === first.place && emptyBar(b));
  return { ...bars, bars: bars.bars.map((b) => (b.id === first.id ? filled(b, keys.bar1) : b.id === second?.id ? filled(b, keys.bar2) : b)) };
}

/** The index tabs, top to bottom (names approved owner s766, copy picks 1A-8A; glossary §6). */
export type LeafId = "place" | "character" | "shop" | "spells" | "map" | "party" | "tap";
export const LEAVES: readonly { id: LeafId; name: string }[] = [
  { id: "place", name: "Place" },
  { id: "character", name: "Character" },
  { id: "shop", name: "Shop" },
  { id: "spells", name: "Spell Book" },
  { id: "map", name: "Map" },
  { id: "party", name: "Party" },
  // lazarus-debug-stream-tap: Original's debug-only Stream Tap panel (registry.ts `debugOnly`), last, only with ?debug=1
  { id: "tap", name: "Stream Tap" },
];

/**
 * The computer book's tabs (owner s805 D1, s803 item 10: one way to each place): the game's own pages only. Settings and Manual
 * live in the menu alone on every device (main s806: one place each, so Dark Mode and Damage in the Margin are only in the
 * Settings window's Look); the phone adds Chat to these (phoneBook.ts).
 */
export const bookLeaves = (state: Pick<GameState, "spells">, party = true, debug = false) => shownLeaves(state, party, debug);

/**
 * The Spell Book tab shows only once the character has a spell (owner s765: warriors, thieves, witchhunters have none), from the
 * engine's `self` push (`state.spells`): hidden while it is null (not pushed yet) or empty.
 */
export const hasSpells = (state: Pick<GameState, "spells">): boolean => (state.spells?.length ?? 0) > 0;

/**
 * The leaves shown for this character. vellum-parity-leaves (U s777): the Party tab shows when the 1.5 screen shows the Party
 * view (`partyShown`: in a party, or under Lazarus with invitees of your own or an invite waiting), passed in as `party`.
 * Stream Tap shows only in debug mode (`debug`: ?debug=1, debug/debugMode.ts), as Original's panel does.
 */
export const shownLeaves = (state: Pick<GameState, "spells">, party = true, debug = false) =>
  LEAVES.filter((l) => (l.id !== "spells" || hasSpells(state)) && (l.id !== "party" || party) && (l.id !== "tap" || debug));

/**
 * New spells since the player last opened the Spell Book (owner s765: highlight the tab when one is learned). `seen` is the
 * saved list of short names; null = none saved yet, so the spells known at first sight are not "new".
 */
export function newSpells(spells: readonly KnownSpell[] | null, seen: readonly string[] | null): string[] {
  if (!spells || seen === null) return [];
  const had = new Set(seen);
  return spells.map((s) => s.short).filter((s) => !had.has(s));
}

export const spellsSeenKey = (account: string, character: string) => `lazarusmud.vellum.spellsSeen.${account}.${character}`;

export function loadSeen(account: string, character: string, storage: () => Storage = () => localStorage): string[] | null {
  try {
    const raw = JSON.parse(storage().getItem(spellsSeenKey(account, character)) ?? "null") as unknown;
    return Array.isArray(raw) ? raw.filter((x): x is string => typeof x === "string") : null;
  } catch {
    return null;
  }
}

export function saveSeen(account: string, character: string, shorts: readonly string[], storage: () => Storage = () => localStorage): void {
  try {
    storage().setItem(spellsSeenKey(account, character), JSON.stringify(shorts));
  } catch {
    // ignored: the highlight shows again next visit
  }
}

/** Hits and Mana as the ribbon draws them: the bar's fill (0-1) and the figure. Mana shows by Original's rule (showPoolBar: a pool
 *  and spells), so a caster whose maximum is 0 or not yet known still gets the bar, empty, with "?" for the maximum
 *  (SYS-platform-beta/lazarus-mana-bar-zero-max). */
export function ribbon(state: Pick<GameState, "hp" | "maxHp" | "ma" | "maxMa" | "caps">): { hits: { fill: number; text: string }; mana: { fill: number; text: string } | null } {
  const fill = (n: number, max: number) => (max > 0 ? Math.max(0, Math.min(1, n / max)) : 0);
  return {
    hits: { fill: fill(state.hp, state.maxHp), text: `${state.hp}/${state.maxHp}` },
    mana: state.ma !== null && showPoolBar(state.caps, state.ma) ? { fill: fill(state.ma, state.maxMa ?? 0), text: `${state.ma}/${state.maxMa || "?"}` } : null,
  };
}
