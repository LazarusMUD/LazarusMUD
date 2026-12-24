import type { ReactNode } from "react";
import type { GlyphId, Reach } from "./glyphIds.js";

/**
 * SYS-platform-beta/v15-spell-icons (owner s753, picks M P S V X on the Action Bar Targeting and Icons page): the Action
 * Bar's effect glyphs, tier marks and reach badges. Drawings from the pick page (heal .. line), plus fire, shock, drain,
 * spark, shift, self and book drawn to match: 24 viewBox, stroke `currentColor`, no fill (style guide §7: SVG only).
 *
 * An effect glyph says what a spell does as the game says it (its name, description and cast lines; `table.ts`); the
 * colour is the effect's theme token (`--fx-<colour>`), never the only signal (the drawing and the short name carry it too).
 */
export const GLYPHS: Readonly<Record<GlyphId, ReactNode>> = {
  heal: <><path d="M12 20.5s-7.5-4.6-7.5-10.4A4.1 4.1 0 0 1 12 7.6a4.1 4.1 0 0 1 7.5 2.5c0 5.8-7.5 10.4-7.5 10.4z" /><path d="M12 10.5v6M9 13.5h6" /></>,
  rain: <><path d="M6.5 12.5a3.8 3.8 0 0 1 .6-7.5 5 5 0 0 1 9.6 1.6 3 3 0 0 1 .3 5.9z" /><path d="M8 15.5l-1 2.5M12 15.5l-1 2.5M16 15.5l-1 2.5M10 19.5l-.6 1.5M14 19.5l-.6 1.5" /><path d="M12 6.8v3.4M10.3 8.5h3.4" /></>,
  bless: <><ellipse cx="12" cy="3.8" rx="4.2" ry="1.4" /><path d="M12 6.8l6.5 2.6v4.1c0 3.9-2.7 6.7-6.5 8.3-3.8-1.6-6.5-4.4-6.5-8.3V9.4z" /><path d="M12 10.5v7M9.6 13h4.8" /></>,
  cure: <><path d="M9.5 3h5M10.2 3v5.2L5.6 16.4A2.6 2.6 0 0 0 7.9 20.3h8.2a2.6 2.6 0 0 0 2.3-3.9L13.8 8.2V3" /><path d="M8 14.5h8" /><path d="M10 17l4-2.5M14 17l-4-2.5" /></>,
  bolt: <><path d="M4 20l9.5-9.5" /><path d="M13.5 10.5l-1.8-.6M13.5 10.5l.6 1.8" /><path d="M17 7l3.2-3.2M17 7l-1 3.5M17 7l3.5-1M17 7l-3.4-.6" /><circle cx="17" cy="7" r="1.5" /></>,
  hammer: <><path d="M5 19.5l8.3-8.3" /><path d="M11.2 6.2l3.4-3.4 6.6 6.6-3.4 3.4z" /><path d="M14 9.5l-2 2" /><path d="M3.5 7.5l1.5.6M6.5 4.5l.6 1.5M3 4l2 2" /></>,
  frost: <><path d="M12 3v18M4.2 7.5l15.6 9M4.2 16.5l15.6-9" /><path d="M10 4.6l2 1.6 2-1.6M10 19.4l2-1.6 2 1.6M4.9 10.2l2.4.4-.9 2.3M19.1 13.8l-2.4-.4.9-2.3" /></>,
  fire: <><path d="M12 21c-3.9 0-6.5-2.6-6.5-6 0-3.5 2.6-5.3 3.4-8.5 1.6 1.4 2.2 3 2.1 4.6 1.6-.8 2.6-2.6 2.6-4.6 2.6 2 4.9 5 4.9 8.5 0 3.4-2.6 6-6.5 6z" /><path d="M12 21c-1.6 0-2.7-1.1-2.7-2.6 0-1.6 1.3-2.4 2.7-4 1.4 1.6 2.7 2.4 2.7 4 0 1.5-1.1 2.6-2.7 2.6z" /></>,
  shock: <path d="M13.5 2.5L5 13.5h6l-1.5 8 8.5-11h-6z" />,
  drain: <><path d="M12 3.5s-6 6.6-6 10.5a6 6 0 0 0 12 0c0-3.9-6-10.5-6-10.5z" /><path d="M9.5 13.5l2.5 2.5 2.5-2.5" /></>,
  bind: <><path d="M12 12.2a.9.9 0 1 1 1.4.8 2.6 2.6 0 1 1-4-1.8 4.4 4.4 0 1 1 6.7 3.2 6.3 6.3 0 1 1-9.5-6.1" /><path d="M4 20l3-3M20 20l-3-3" /></>,
  sight: <><path d="M3 13s3.4-5.5 9-5.5 9 5.5 9 5.5-3.4 5.5-9 5.5S3 13 3 13z" /><circle cx="12" cy="13" r="2.4" /><path d="M12 2.5v2.4M5.5 4.8l1.4 1.9M18.5 4.8l-1.4 1.9" /></>,
  shift: <><path d="M4.5 11a7.5 7.5 0 0 1 13-4.2L19.5 9" /><path d="M19.5 4.5V9H15" /><path d="M19.5 13a7.5 7.5 0 0 1-13 4.2L4.5 15" /><path d="M4.5 19.5V15H9" /></>,
  spark: <><path d="M11 4l1.7 5.6L18 11l-5.3 1.4L11 18l-1.7-5.6L4 11l5.3-1.4z" /><path d="M18.5 3v4M16.5 5h4" /></>,
  self: <><circle cx="12" cy="8.5" r="3.2" /><path d="M5.5 20.5c.8-3.8 3.3-5.8 6.5-5.8s5.7 2 6.5 5.8" /><path d="M3.5 7l1.8.8M20.5 7l-1.8.8M12 2v1.8" /></>,
  song: <><path d="M9 17.5V6.2l10-2.2v11.3" /><circle cx="6.8" cy="17.6" r="2.3" /><circle cx="16.8" cy="15.4" r="2.3" /><path d="M9 9.4l10-2.2" /></>,
  claw: <path d="M6.5 4c2.5 4.6 2.6 10.6.4 16M12 3.5c2.5 4.8 2.6 11 .4 16.8M17.5 4c2.5 4.6 2.6 10.6.4 16" />,
  // Actions, item verbs and screens (neutral tile): the pick page's drawings and the action catalog's own.
  attack: <><path d="M14.5 4H20v5.5L10 19.5 4.5 14z" /><path d="M4 20l3-3M7.5 13.5l3 3" /></>,
  rest: <path d="M20 15A8 8 0 1 1 9 4a6.5 6.5 0 0 0 11 11z" />,
  flask: <><path d="M10 3h4M10.5 3v4.5a6.5 6.5 0 1 0 3 0V3" /><path d="M6.4 14h11.2" /></>,
  pack: <><path d="M8 7V6a4 4 0 0 1 8 0v1" /><path d="M5 8h14l-1.2 11.2A2 2 0 0 1 15.8 21H8.2a2 2 0 0 1-2-1.8z" /></>,
  line: <><rect x="3.5" y="5" width="17" height="14" rx="2" /><path d="M7 10l3 2.5L7 15M12 15h5" /></>,
  lines: <><rect x="5.5" y="3" width="15" height="12" rx="2" /><path d="M3.5 7v10a2 2 0 0 0 2 2h11" /><path d="M9 7.5l2.5 2L9 11.5M13 11.5h4" /></>,
  book: <><path d="M4 5.5A2.5 2.5 0 0 1 6.5 3H20v15H6.5A2.5 2.5 0 0 0 4 20.5z" /><path d="M4 20.5A2.5 2.5 0 0 0 6.5 23H20v-5" /><path d="M11 7.5l1 2.5 2.5 1-2.5 1-1 2.5-1-2.5-2.5-1 2.5-1z" /></>,
  stats: <><path d="M6 3h9l3 3v15H6z" /><path d="M9 10h6M9 14h6M9 18h3" /></>,
  coins: <><ellipse cx="12" cy="7" rx="6" ry="2.5" /><path d="M6 7v4c0 1.4 2.7 2.5 6 2.5s6-1.1 6-2.5V7" /><path d="M6 11v4c0 1.4 2.7 2.5 6 2.5s6-1.1 6-2.5v-4" /></>,
  travel: <path d="M20 12a8 8 0 1 1-2.5-5.8M20 4v5h-5" />,
  look: <><circle cx="11" cy="11" r="6" /><path d="M20 20l-4.5-4.5" /></>,
  inventory: <><path d="M8 7V6a4 4 0 0 1 8 0v1" /><path d="M5 8h14l-1.2 11.2A2 2 0 0 1 15.8 21H8.2a2 2 0 0 1-2-1.8z" /></>,
  who: <><circle cx="9" cy="8" r="3.2" /><path d="M3 19c.8-3.4 3.2-5 6-5s5.2 1.6 6 5" /><path d="M16 5.5a3 3 0 0 1 0 5.6M18 14c1.6.7 2.6 2.3 3 5" /></>,
  search: <><path d="M4 20l6-6" /><circle cx="14" cy="10" r="5" /><path d="M14 7.5v5M11.5 10h5" /></>,
  backstab: <><path d="M19 5L9 15M15 5h4v4" /><path d="M9 15l-3.5 1 1-3.5" /><path d="M4 20l2.5-2.5" /></>,
  sneak: <><path d="M7 18c0-2 1-3 2.5-3S12 16 12 18M12 14c0-2 1-3 2.5-3S17 12 17 14" /><circle cx="7" cy="10" r="1" /><circle cx="17" cy="7" r="1" /></>,
  hide: <><path d="M3 12s3.5-6 9-6 9 6 9 6-3.5 6-9 6-9-6-9-6z" /><path d="M4 4l16 16" /></>,
  stepback: <path d="M19 12H5m6-6-6 6 6 6" />,
  shop: <><path d="M4 9l1.5-5h13L20 9z" /><path d="M5.5 9v11h13V9" /><path d="M10 20v-5h4v5" /></>,
};

export { GLYPH_IDS, isGlyph, FX, isFx, PICKABLE, REACH_NAMES } from "./glyphIds.js";
export type { GlyphId, Fx, Reach } from "./glyphIds.js";
const REACH: Readonly<Record<Reach, ReactNode>> = {
  self: <circle cx="6" cy="6" r="2.4" />,
  one: <><circle cx="6" cy="4" r="2" /><path d="M2.5 11c.5-2.3 1.8-3.4 3.5-3.4s3 1.1 3.5 3.4" /></>,
  party: <><circle cx="3" cy="7" r="1.5" /><circle cx="6" cy="4" r="1.5" /><circle cx="9" cy="7" r="1.5" /></>,
  room: <><circle cx="6" cy="6" r="4.3" /><circle cx="6" cy="6" r="1.2" /></>,
  foe: <><circle cx="6" cy="6" r="3.6" /><path d="M6 .8v2.4M6 8.8v2.4M.8 6h2.4M8.8 6h2.4" /></>,
};

/** A glyph as an SVG (decorative: the slot button carries the name). */
export function Glyph({ id, className }: { id: GlyphId; className?: string }) {
  return <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{GLYPHS[id]}</svg>;
}

/** Owner pick P: tier 2 adds a halo, 3 rays as well; 4 is the gold frame (the tile's CSS). */
export function TierMark({ tier }: { tier: number }) {
  if (tier < 2) return null;
  return (
    <svg className="lz-tier" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeLinecap="round" aria-hidden="true">
      <circle cx="12" cy="12" r="11" strokeDasharray="2 2.2" />
      {tier >= 3 && <path d="M12 .5v2.2M12 21.3v2.2M.5 12h2.2M21.3 12h2.2M3.9 3.9l1.6 1.6M18.5 18.5l1.6 1.6M3.9 20.1l1.6-1.6M18.5 5.5l1.6-1.6" />}
    </svg>
  );
}

export function ReachBadge({ reach }: { reach: Reach }) {
  return <span className="lz-reach" aria-hidden="true"><svg viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeLinecap="round">{REACH[reach]}</svg></span>;
}
