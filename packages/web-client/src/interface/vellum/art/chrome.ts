import { ICON_DIR, iconSet } from "./icons.js";
import type { GlyphId } from "../../spellIcons/glyphIds.js";

/**
 * SYS-platform-beta/vellum-art-plates: the book's drawn trim, in the same two sets as the tab tiles (owner s768: pewter on
 * the standard page, chalk on Slate and Dark): the picture frame, the painted keys and the name tokens. Files:
 * `public/vellum/icons/<set>/{frame,key-<name>,tok-<kind>}.webp`, built by `scripts/vellum-art.ts` from the stream's PNGs.
 * Credits: public/vellum/CREDITS.md (the frame is our own drawing; keys and tokens repaint game-icons.net glyphs, CC BY 3.0).
 */

/**
 * The painted keys. The first 13 are named by what the key does; SYS-platform-beta/vellum-painted-keys (owner s791 "painted ones
 * for everything") adds one per Action Bar glyph (named by the glyph id), so every key on the book's bar is a painting. `get` has
 * no glyph today (main s791): drawn, shipped, unused.
 */
export const KEY_ICONS = [
  "attack", "harm", "hammer", "heal", "bless", "protect", "turn", "chant", "cure", "rest", "look", "search", "get",
  "rain", "frost", "fire", "shock", "drain", "bind", "sight", "shift", "claw", "flask", "pack", "line", "lines", "book", "stats",
  "coins", "travel", "inventory", "who", "backstab", "sneak", "hide", "stepback", "shop",
] as const;
export type KeyIconName = (typeof KEY_ICONS)[number];

/**
 * vellum-painted-keys: the painting for each Action Bar glyph. A glyph with its own painting maps to itself; four share one
 * (main s791): bolt -> harm, song -> chant, self -> protect, spark (Help) -> turn. Typed by GlyphId, so a new glyph fails the
 * typecheck until it has a painting.
 */
export const GLYPH_PAINTING: Readonly<Record<GlyphId, KeyIconName>> = {
  heal: "heal", rain: "rain", bless: "bless", cure: "cure", bolt: "harm", hammer: "hammer", frost: "frost", fire: "fire",
  shock: "shock", drain: "drain", bind: "bind", sight: "sight", shift: "shift", spark: "turn", self: "protect", song: "chant",
  claw: "claw", attack: "attack", rest: "rest", flask: "flask", pack: "pack", line: "line", lines: "lines", book: "book",
  stats: "stats", coins: "coins", travel: "travel", look: "look", inventory: "inventory", who: "who", search: "search",
  backstab: "backstab", sneak: "sneak", hide: "hide", stepback: "stepback", shop: "shop",
};

/** The name tokens: a shield per calling, a plain shield for anyone else, a round token for a creature and for a keeper. */
export const TOKENS = ["warrior", "cleric", "thief", "bard", "mage", "plain", "creature", "keeper"] as const;
export type TokenKind = (typeof TOKENS)[number];

/** A key's drawn size; the key shows it smaller. */
export const KEY_PX = 144;
/** A token's drawn size (a shield is taller than wide). */
export const TOKEN_SIZE = { width: 152, height: 170 } as const;
/** The frame is a square nine-slice: `FRAME_SLICE` px of band on each side of a `FRAME_PX` square. */
export const FRAME_PX = 192;
export const FRAME_SLICE = 28;

// cap: measured: the tab tiles weigh 3-4 KB at 144 px; twice that leaves room, and a file past it has lost its transparency or its size
export const ICON_CAP_KB = 8;
// cap: measured: the frame's beading is the busiest drawing of the set (192 px, 2 KB at quality 82); three times that, as for the tiles' two
export const FRAME_CAP_KB = 6;

export const frameSrc = (dark: boolean): string => `${ICON_DIR}/${iconSet(dark)}/frame.webp`;

/** The painting for a key, or null for a name with no drawing. */
export function keyIcon(name: string, dark: boolean): string | null {
  return (KEY_ICONS as readonly string[]).includes(name) ? `${ICON_DIR}/${iconSet(dark)}/key-${name}.webp` : null;
}

/** A token's file; a kind with no drawing gets the plain shield. */
export function tokenArt(kind: string, dark: boolean): string {
  return `${ICON_DIR}/${iconSet(dark)}/tok-${(TOKENS as readonly string[]).includes(kind) ? kind : "plain"}.webp`;
}

const CALLINGS: readonly TokenKind[] = ["warrior", "cleric", "thief", "bard", "mage"];

/**
 * The token for a name in the room: a creature's round token, a calling's shield when the class is one of the five drawn
 * (common words only: a class with a name of its own gets the plain shield), else the plain shield.
 */
export function tokenKindOf(cls: string | null | undefined, creature = false): TokenKind {
  if (creature) return "creature";
  const c = (cls ?? "").trim().toLowerCase();
  return CALLINGS.find((k) => k === c) ?? "plain";
}
