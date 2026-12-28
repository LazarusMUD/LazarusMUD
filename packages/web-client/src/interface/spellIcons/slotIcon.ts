import { ACTIONS } from "@lazarus/automation/model/actions/catalog";
import type { KnownSpell } from "@lazarus/automation/model/stream/game-state";
import { spellOnYou, type OnYou } from "../buffChips.js";
import { slotKind, type BarSlot, type SlotScreen } from "../bars.js";
import { isGlyph, PICKABLE, type Fx, type GlyphId, type Reach } from "./glyphIds.js";
import { SPELL_ICON_TABLE } from "./table.js";
import { spellKey } from "@lazarus/automation/nav/spellIcons";

/**
 * SYS-platform-beta/v15-spell-icons (owner s753, picks M P S V X): what a bar slot's tile shows.
 *
 * Faithfulness (owner accepted the pick page's rule): a spell's effect glyph comes only from the icon the world's sysop set on it
 * (client-spell-icon-from-world, nav.json `spellIcons`) or the reviewed table
 * (`table.ts`: the shipped world's spells, checked by hand against each spell's name, description and cast lines), found by
 * its short name and name. A spell the table doesn't list (a custom world's new or renamed spell) gets only the plain glyph
 * its aim already shows (harm when it takes a monster or the room, on-you when it goes only on you, else help), unless the
 * player picked one in the Fill form. Nothing here reads the spell's ability data. The reach badge is how a press aims
 * (`aimSpell`'s facts), and the ring is on only while the spell is on you (`spellOnYou`: the lines `st` prints, as the server names them): no timers.
 */
export interface SlotIcon {
  glyph: GlyphId;
  fx: Fx;
  /** 1 plain, 2 halo, 3 rays, 4 gold frame (pick P); 1 for everything but a listed spell. */
  tier: number;
  /** The reach badge (pick V); null = no badge (not a spell, or the spell isn't known yet). */
  reach: Reach | null;
  /** The text under the tile (pick S): a spell's short name (what players type), else the slot's label. */
  text: string;
  /** A spell's full name, for the hover text; null when there is none. */
  full: string | null;
  /** A buff the game says is on you (pick X), from the lines `st` prints. */
  on: boolean;
}

/** FNV-1a of "short|name" in lower case: the table's key, and nav.json `spellIcons`' (automation nav/spellIcons.ts). */
export { spellKey };

/** nav.json `spellIcons` (client-spell-icon-from-world): spellKey -> the icon word the world's sysop set on the spell. */
export type WorldSpellIcons = Readonly<Record<string, string>>;

/** How a press of the spell aims (the same facts `aimSpell` and the Help Target read). */
export function spellReach(s: KnownSpell): Reach {
  if (s.attack === "room") return "room";
  if (s.onParty) return "party";
  if (s.onMonster ?? s.attack === "monster") return "foe";
  if (s.onUser) return "one";
  return "self";
}

export type SpellLook = Pick<SlotIcon, "glyph" | "fx" | "tier">;

/** The look the world or the reviewed table gives the spell of these names; null = neither lists it. */
function listedLook(short: string, name: string, world?: WorldSpellIcons | null): SpellLook | null {
  const key = spellKey(short, name);
  const row = SPELL_ICON_TABLE[key];
  const set = world?.[key];
  const pick = set ? PICKABLE.find((p) => p.glyph === set) : undefined;
  if (pick) return { glyph: pick.glyph, fx: pick.fx, tier: row ? row[2] : 1 };
  return row ? { glyph: row[0], fx: row[1], tier: row[2] } : null;
}

/**
 * The look of a spell or item effect that is on you (buff-strip-server-names), known to this character or not: your own spell's
 * look, else the one its names are listed under, else the plain spark (its aim is not yours to know).
 */
export function effectLook(e: { short: string | null; name: string }, spells: readonly KnownSpell[] | null, world?: WorldSpellIcons | null): SpellLook {
  const own = spells?.find((s) => s.short === e.short && s.name === e.name);
  if (own) return spellLook(own, world);
  return listedLook(e.short ?? "", e.name, world) ?? { glyph: "spark", fx: "act", tier: 1 };
}

/**
 * A spell's glyph, colour and tier: the icon the world set on it (client-spell-icon-from-world: the sysop chose it, so it beats
 * the reviewed table; its colour is the picker's, its tier the table's row when listed), else the reviewed row, else the plain
 * glyph its aim shows. A word the picker doesn't offer is ignored. The player's own Fill pick goes over all of these (slotIcon).
 */
export function spellLook(s: KnownSpell, world?: WorldSpellIcons | null): SpellLook {
  const listed = listedLook(s.short, s.name, world);
  if (listed) return listed;
  const reach = spellReach(s);
  if (reach === "foe" || reach === "room" || s.harmful) return { glyph: "bolt", fx: "harm", tier: 1 };
  if (reach === "self") return { glyph: "self", fx: "guard", tier: 1 };
  return { glyph: "spark", fx: "guard", tier: 1 };
}

// A Typed Line that casts: the verbs the game takes for cast (c, ca, cas, cast) and for Kai (invo..invoke).
const CAST_LINE = /^\s*(?:c|ca|cas|cast|invo|invok|invoke)\s+(\S+)/i;

const SCREEN_GLYPH: Readonly<Record<SlotScreen, GlyphId>> = { pack: "pack", stats: "stats", spells: "book", bank: "coins" };
const ITEM_GLYPH: Readonly<Record<string, GlyphId>> = { drink: "flask", eat: "flask", read: "book" };
const SWITCH_GLYPH: Readonly<Record<string, GlyphId>> = { nextchar: "who", stepback: "stepback" };

/**
 * lazarus-first-minute-fixes c (owner s858): the generic drawings, given to a key that has no picture of its own (a typed
 * command, a line list). They tell such keys apart from nothing, so where a key shows only its picture these show their word too.
 */
export const isGenericGlyph = (glyph: GlyphId): boolean => glyph === "line" || glyph === "lines";

const neutral = (glyph: GlyphId, text: string): SlotIcon => ({ glyph, fx: "act", tier: 1, reach: null, text, full: null, on: false });

function spellIcon(short: string, spells: readonly KnownSpell[] | null, up: OnYou | null, world: WorldSpellIcons | null, text?: string): SlotIcon {
  const known = spells?.find((s) => s.short.toLowerCase() === short.toLowerCase());
  if (!known) return { glyph: "spark", fx: "act", tier: 1, reach: null, text: text ?? short, full: null, on: false };
  const look = spellLook(known, world);
  const on = !!up && spellOnYou(known, up);
  return { ...look, reach: spellReach(known), text: text ?? known.short, full: known.name, on };
}

/**
 * The tile for a slot; null for a Set key (it keeps its own mark). `icon` on the slot is the player's pick (Fill form): it
 * changes the drawing and its colour only, never the reach or the ring.
 */
export function slotIcon(slot: BarSlot, spells: readonly KnownSpell[] | null, up: OnYou | null, world: WorldSpellIcons | null = null): SlotIcon | null {
  const base = baseIcon(slot, spells, up, world);
  if (!base || !slot.icon || !isGlyph(slot.icon)) return base;
  const pick = PICKABLE.find((p) => p.glyph === slot.icon);
  return { ...base, glyph: slot.icon, fx: pick?.fx ?? "act", tier: 1 };
}

function baseIcon(slot: BarSlot, spells: readonly KnownSpell[] | null, up: OnYou | null, world: WorldSpellIcons | null): SlotIcon | null {
  switch (slotKind(slot)) {
    case "spell":
      return spellIcon((slot as { spell: string }).spell, spells, up, world);
    case "line": {
      const line = (slot as { line: string }).line;
      const m = CAST_LINE.exec(line);
      const known = m && spells?.find((s) => s.short.toLowerCase() === m[1].toLowerCase());
      return known ? spellIcon(known.short, spells, up, world, slot.label) : neutral("line", slot.label);
    }
    case "item":
      return neutral(ITEM_GLYPH[(slot as { verb: string }).verb.toLowerCase()] ?? "pack", slot.label);
    case "screen":
      return neutral(SCREEN_GLYPH[(slot as { screen: SlotScreen }).screen] ?? "line", slot.label);
    case "client":
      return neutral(SWITCH_GLYPH[(slot as { action: string }).action] ?? "line", slot.label);
    case "action": {
      const def = ACTIONS.find((a) => a.id === (slot as { action: string }).action);
      return neutral(def && isGlyph(def.icon) ? def.icon : "line", slot.label);
    }
    case "sequence":
      return neutral("lines", slot.label);
    case "travel":
      return neutral("travel", slot.label);
    case "set":
      return null;
  }
}
