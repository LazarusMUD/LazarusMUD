/**
 * The colour palette table (SYS-preferences/palette-effect). `SET PALETTE n` stores 0..3 at player+0x7b4; every DLL
 * reader that colours output indexes a 15-row x 4-column table of far pointers with it: the string for `slot` and
 * the VIEWER's palette `n` is DS:(slot * 0x10 + n * 4). The reader passes a slot; a slot above 14 (the `0xff` the
 * `_TELL_ROOM` / `_TELL_GAME` callers pass) means "no colour" (`if (slot <=)`), and an EMPTY cell emits
 * nothing at all.
 *
 * Source: the table (desk read, re-analyst 2026-10-18) and the live raw bytes in
 * harness/fixtures/multisession/palette.json (slots 0, 1, 2, 3, 8, 13, 14 under all four palettes). Palette 0 is the
 * default and what every older fixture was captured under.
 *
 * Each cell is the SGR parameter string, `ESC[<sgr>m`; slot 9 under palette 2 and slot 10 under palette 2 are the
 * two cells that are not a single sequence (a foreground then a background; a background alone).
 */

/** Slot ids, named by the reader that uses them (module header above for the table). */
export const enum Slot {
  /** `_DISPLAY_VISIBLE_EXITS`: the label. */
  ExitsLabel = 0,
  /** `_DISPLAY_ROOM_DESC`: "Also here: ", its separators and its closing period. */
  AlsoHereLabel = 1,
  /** `_PRF_PROMPT`: "[HP=" ... "]:"; `_SUBSTITUTE_STRING` `%d`. */
  Prompt = 2,
  /** `_GET_HP_COLOUR`: HP above half; a caster's MA number. */
  HpHigh = 3,
  /** `_GET_HP_COLOUR`: HP above a quarter. */
  HpMid = 4,
  /** `_GET_HP_COLOUR`: HP at or below a quarter. */
  HpLow = 5,
  /** `_DISPLAY_SPELL_SUCCESS`: a spell whose +0xc1 is 3. */
  SpellType3 = 6,
  /** `_DISPLAY_SPELL_SUCCESS`: every other spell. */
  SpellOther = 7,
  /** `_DISPLAY_ROOM_DESC`: a player name, and a monster name its alignment leaves to the palette. */
  AlsoHereName = 8,
  /** `_MOVE_USER` leave / arrive lines: the mover's name. */
  MoveName = 9,
  /** `_MOVE_USER` leave / arrive lines: the colour sent after the line. */
  MoveEnd = 10,
  /** `_MOVE_USER` leave / arrive lines: the sentence. */
  MoveBody = 11,
  /** `_HANDLE_LJN_ACTIONS`: social and action lines. */
  Action = 12,
  /** `_CMD_WHISPER`: the telepath text. */
  Telepath = 13,
  /** `_TELL_GAME` (`_CMD_GOSSIP`, `_CMD_AUCTION`): the channel text. */
  Channel = 14,
}

/** No colour: the slot the DLL's callers pass as `0xff` (anything above 14). */
export const NO_SLOT = 0xff;

const E = (sgr: string): string => `\x1b[${sgr}m`;

/** TABLE[slot][palette], the empty string for an empty cell. */
const TABLE: readonly (readonly [string, string, string, string])[] = [
  /* 0  */ [E("0;32"), E("0;33"), E("0;32"), E("0;32")],
  /* 1  */ [E("0;35"), E("0;32"), E("1;35"), E("0;35")],
  /* 2  */ [E("0;37"), E("0;37"), E("0;36"), E("0;36")],
  /* 3  */ ["", "", E("1;36"), E("1;36")],
  /* 4  */ [E("1;37"), E("1;37"), E("0;37"), E("0;37")],
  /* 5  */ [E("1;31"), E("1;31"), E("1;31"), E("1;31")],
  /* 6  */ [E("1;34"), E("1;34"), E("1;36"), E("1;36")],
  /* 7  */ [E("1;31"), E("1;31"), E("1;31"), E("1;31")],
  /* 8  */ [E("1;35"), "", "", E("1;35")],
  /* 9  */ [E("1;31"), E("0;31"), `${E("0;30")}${E("47")}`, E("1;31")],
  /* 10 */ ["", "", E("40"), ""],
  /* 11 */ [E("0;32"), E("0;32"), "", E("0;32")],
  /* 12 */ [E("0;32"), E("0;32"), E("0;32"), E("0;32")],
  /* 13 */ [E("0;37"), E("0;37"), E("0;37"), E("1;36")],
  /* 14 */ [E("0;35"), E("0;36"), E("1;35"), E("1;36")],
];

export const PALETTE_COUNT = 4;
export const PALETTE_SLOTS = TABLE.length;

/** Whatever carries a palette byte (`Player`, or a test's stand-in). */
export interface HasPalette {
  palette?: number;
}

/**
 * The colour string for `slot` under the viewer's palette: `""` for an empty cell or a slot above 14. `viewer` is a
 * player (its +0x7b4) or the byte itself; a byte outside 0..3 reads as palette 0 (`SET PALETTE` stores 0..3 and `_LOAD_PLAYER`
 * resets a saved byte above 3 to 0, data/database.ts does the same on load).
 */
export function paletteColour(viewer: HasPalette | number | undefined, slot: number): string {
  if (slot < 0 || slot >= TABLE.length) return "";
  const raw = typeof viewer === "number" ? viewer : viewer?.palette ?? 0;
  const pal = Number.isInteger(raw) && raw >= 0 && raw < PALETTE_COUNT ? raw : 0;
  return TABLE[slot][pal];
}

/**
 * `_GET_HP_COLOUR(hp, maxHp, palette)` (integer division): slot 3 above half the maximum, slot 4 above a
 * quarter, else slot 5. Exactly half is NOT above half.
 */
export function hpColourSlot(hp: number, maxHp: number): Slot {
  if (Math.trunc(maxHp / 2) < hp) return Slot.HpHigh;
  if (Math.trunc(maxHp / 4) < hp) return Slot.HpMid;
  return Slot.HpLow;
}

/** `_GET_HP_COLOUR` as the string the viewer sees. */
export function hpColour(viewer: HasPalette | number | undefined, hp: number, maxHp: number): string {
  return paletteColour(viewer, hpColourSlot(hp, maxHp));
}

/**
 * A colour a room broadcast leaves for each RECIPIENT's palette (`_TELL_ROOM` passes a slot as its last argument and
 * sends `slot * 0x10 + recipient palette * 4` to every listener). The engine builds one string for the
 * whole room, so the slot travels inside it as a private-use mark (U+E000 plus the slot in hex) and the delivery layer
 * (`net/session.ts` `Session.send`) swaps it for the receiving player's colour. A string never delivered to a
 * session (a unit test's captured `sendToRoom`) keeps the marks; `stripPaletteMarks` reads those as plain text.
 */
export const PALETTE_MARK = "\uE000";
export const slotMark = (slot: number): string => `${PALETTE_MARK}${slot.toString(16)}`;
const MARK_RE = /\uE000([0-9a-f])/g;

/** The marks replaced by the viewer's colours (slot `s` under `viewer.palette`). */
export function resolvePaletteMarks(text: string, viewer: HasPalette | number | undefined): string {
  return text.includes(PALETTE_MARK) ? text.replace(MARK_RE, (_m, h: string) => paletteColour(viewer, parseInt(h, 16))) : text;
}

/** The marks removed: the plain text a mark-carrying string reads as before any colour is chosen. */
export function stripPaletteMarks(text: string): string {
  return text.includes(PALETTE_MARK) ? text.replace(MARK_RE, "") : text;
}
