import { SPELL_ICONS } from "@lazarus/game-model";

/**
 * SYS-platform-beta/v15-spell-icons: the icons' plain data (glyph ids, effect colours, the picker's list, reach names), with no
 * JSX. SYS-platform-beta/offline-runner-react-crash: the offline runner's worker bundle reaches this through `bars.ts`, and is
 * built without the web client's tsconfig in the engine image, so JSX anywhere in its import graph throws "React is not
 * defined" at load. The drawings stay in `glyphs.tsx`; `headlessNoJsx.test.ts` keeps every `.tsx` out of the worker's graph.
 */

/** Every drawing `glyphs.tsx` has (its `GLYPHS` is typed by this list, so the two can't drift). */
export const GLYPH_IDS = [
  "heal", "rain", "bless", "cure", "bolt", "hammer", "frost", "fire", "shock", "drain", "bind", "sight", "shift",
  "spark", "self", "song", "claw", "attack", "rest", "flask", "pack", "line", "lines", "book", "stats", "coins",
  "travel", "look", "inventory", "who", "search", "backstab", "sneak", "hide", "stepback", "shop",
] as const;
export type GlyphId = (typeof GLYPH_IDS)[number];
export const isGlyph = (g: unknown): g is GlyphId => typeof g === "string" && (GLYPH_IDS as readonly string[]).includes(g);

/** The effect colours (owner pick M): each is a theme token `--fx-<id>`; `act` is the neutral tile (actions, items, screens). */
export const FX = ["heal", "guard", "harm", "cold", "cure", "bind", "song", "kai", "sight", "act"] as const;
export type Fx = (typeof FX)[number];
export const isFx = (c: unknown): c is Fx => typeof c === "string" && (FX as readonly string[]).includes(c);

/**
 * The glyphs the Fill form's picker offers (effects first, then actions), each with the colour it takes there: game-model's list
 * (SYS-platform-beta/client-spell-icon-from-world), the same words a world's spells.icon may hold in the editor.
 */
export const PICKABLE: readonly { glyph: GlyphId; fx: Fx; name: string }[] = SPELL_ICONS;

/** Who a press reaches (owner pick V): the badge in the tile's bottom-right corner. */
export type Reach = "self" | "one" | "party" | "room" | "foe";
export const REACH_NAMES: Readonly<Record<Reach, string>> = { self: "On you", one: "You or one player", party: "Your party", room: "The room", foe: "One target" };
