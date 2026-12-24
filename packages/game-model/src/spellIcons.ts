/*
 * SYS-platform-beta/editor-spell-icon-pick: the Action Bar icons a spell record may name in its `icon` field (schema.ts
 * spells.icon). The list is the Fill form's picker (web-client `interface/spellIcons/glyphIds.ts` PICKABLE, owner s753
 * v15-spell-icons): the client's PICKABLE is this list (SYS-platform-beta/client-spell-icon-from-world), so the two can't drift.
 *
 * Ours, not the game's: the DLL has no such field. It changes only the tile the web client draws; the game never reads it.
 */
export const SPELL_ICONS = [
  { glyph: "heal", fx: "heal", name: "Heal" }, { glyph: "rain", fx: "heal", name: "Party Heal" },
  { glyph: "bless", fx: "guard", name: "Protect" }, { glyph: "spark", fx: "guard", name: "Help" },
  { glyph: "cure", fx: "cure", name: "Cure" }, { glyph: "bolt", fx: "harm", name: "Harm" },
  { glyph: "hammer", fx: "harm", name: "Strike" }, { glyph: "fire", fx: "harm", name: "Fire" },
  { glyph: "frost", fx: "cold", name: "Cold" }, { glyph: "shock", fx: "harm", name: "Lightning" },
  { glyph: "drain", fx: "harm", name: "Drain" }, { glyph: "bind", fx: "bind", name: "Hold or Curse" },
  { glyph: "sight", fx: "sight", name: "Sight" }, { glyph: "shift", fx: "act", name: "Move" },
  { glyph: "self", fx: "guard", name: "On You" }, { glyph: "song", fx: "song", name: "Song" },
  { glyph: "claw", fx: "kai", name: "Kai" }, { glyph: "attack", fx: "act", name: "Attack" },
  { glyph: "rest", fx: "act", name: "Rest" }, { glyph: "flask", fx: "act", name: "Potion" },
  { glyph: "pack", fx: "act", name: "Pack" }, { glyph: "line", fx: "act", name: "Typed Line" },
  { glyph: "look", fx: "act", name: "Look" }, { glyph: "search", fx: "act", name: "Search" },
  { glyph: "sneak", fx: "act", name: "Sneak" }, { glyph: "hide", fx: "act", name: "Hide" },
  { glyph: "backstab", fx: "act", name: "Backstab" }, { glyph: "coins", fx: "act", name: "Coins" },
  { glyph: "travel", fx: "act", name: "Travel" }, { glyph: "book", fx: "act", name: "Book" },
] as const;

export type SpellIconId = (typeof SPELL_ICONS)[number]["glyph"];
/** The words a spell's `icon` may hold. */
export const SPELL_ICON_IDS: readonly SpellIconId[] = SPELL_ICONS.map((i) => i.glyph);
/** What the editor's dropdown shows for each word. */
export const SPELL_ICON_NAMES: Readonly<Record<string, string>> = Object.fromEntries(SPELL_ICONS.map((i) => [i.glyph, i.name]));
