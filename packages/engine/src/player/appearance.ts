/**
 * Appearance vocabulary + the `_DISPLAY_USER_DESC` hair/eye phrase.
 *
 * SYS-character-creation/appearance-mapping + appearance-vocab. The three live appearance bytes of the
 * DLL player record, and their index -> word tables, were enumerated against the real DLL by the
 * micro-oracle (`scripts/dll-driver/configs/appearance_desc.json`, truth table
 * `harness/fixtures/truth-tables/appearance-desc.csv`, diffed by `appearance.truthTable.test.ts`):
 *
 *   player+0x6cd  hair LENGTH  (creation form field HAIR_LEN, FSDORD 0x16)  0..5, anything else = 0 ("no")
 *   player+0x6ce  hair COLOUR  (HAIR_COL, FSDORD 0x17)                      0..9, anything else = 0 (black)
 *   player+0x6d0  EYE colour   (EYE_COL,  FSDORD 0x18)                      0..16, anything else = 0 (black)
 *   player+0x6cf, +0x6d1       never read by the description (copied only to/from the BBSGEN
 *                              permanent-info record, +0x40/+0x42; always 0 from `_CREATE_PLAYER`)
 *
 * The engine persists the WORD (not the byte): the list index IS the DLL byte. Words are the DLL's
 * description strings, lower-case; the creation FORM labels differ only in
 * capitalisation/hyphenation ("Dark-Brown" vs "dark brown") and are not used anywhere the player sees
 * the result. Hair length 0 is "None" on the form and "no" in the description -> engine value "none".
 *
 * A world may carry its own lists (`world.json` hairLengths / hairColors / eyeColors, SYS-platform-beta/appearance-words-editable;
 * owner s727): the form offers them and the description prints them, in the same byte rules (the first hair length is no hair and
 * prints the game text's no-hair word with the colour dropped; an unknown word reads as the first). A world without them (the
 * vanilla world) reads the game text's lists, so its words and description are vanilla's.
 *
 * §1a: pure index -> string table; no timing/RNG/host input.
 */

import { worldAnchors, type WorldData } from "../data/worldData.js";
import { dll } from "../originals/text.js";

/** What the lists are read from: a game's data (its `world`), or none = the game text's lists. */
type WorldSource = { world?: WorldData } | null | undefined;

// The description words, read at use (the text installs at boot): `_DISPLAY_USER_DESC`'s tables.
const LEN_WORD_IDS = ["1160:14c5", "1160:14c8", "1160:14cf", "1160:14e0", "1160:14e6", "1160:14f4"] as const;
const HAIR_COLOR_IDS = [
  "1160:1486", "1160:148c", "1160:1492", "1160:1499", "1160:149d", "1160:14a3", "1160:14ae", "1160:14b5", "1160:14bb", "1160:14c0",
] as const;
const EYE_COLOR_IDS = [
  "1160:1486", "1160:1502", "1160:150a", "1160:1511", "1160:151b", "1160:1524", "1160:152e", "1160:1538",
  "1160:1543", "1160:1550", "1160:155d", "1160:1568", "1160:14a3", "1160:1576", "1160:157c",
  "1160:1583", "1160:158c",
] as const;

/** Index = DLL byte at player+0x6cd: the stored words. Index 0 is ours ("none"; the DLL prints "no"), the rest are the length words without their trailing space. */
export function hairLengths(data?: WorldSource): readonly string[] {
  return worldAnchors(data).appearance.hairLength ?? ["none", ...LEN_WORD_IDS.slice(1).map((id) => dll(id).trimEnd())];
}
/** Index = DLL byte at player+0x6ce. */
export function hairColors(data?: WorldSource): readonly string[] {
  return worldAnchors(data).appearance.hairColor ?? HAIR_COLOR_IDS.map((id) => dll(id));
}
/** Index = DLL byte at player+0x6d0. */
export function eyeColors(data?: WorldSource): readonly string[] {
  return worldAnchors(data).appearance.eyeColor ?? EYE_COLOR_IDS.map((id) => dll(id));
}

/** Word -> DLL byte; an unknown word is what the DLL calls "out of range" (index 0 behaviour). */
function indexOr(list: readonly string[], word: string): number {
  const i = list.indexOf(word);
  return i < 0 ? 255 : i;
}

/**
 * The three `_DISPLAY_USER_DESC` description buffers (DS 0xf9 / 0x10b / 0x117), exactly as the DLL
 * leaves them: the length word carries a trailing space, and an out-of-range or zero length ("no")
 * BLANKS the colour buffer (the switch default also overwrites it).
 */
export function appearanceBuffers(
  hairLengthIdx: number,
  hairColorIdx: number,
  eyeColorIdx: number,
): { hairLen: string; hairCol: string; eyeCol: string } {
  const lenId = LEN_WORD_IDS[hairLengthIdx];
  const hairLen = dll(lenId ?? LEN_WORD_IDS[0]);
  const hairColId = HAIR_COLOR_IDS[hairColorIdx];
  const hairCol = hairLengthIdx >= 1 && hairLengthIdx <= 5 ? dll(hairColId ?? HAIR_COLOR_IDS[0]) : "";
  const eyeCol = dll(EYE_COLOR_IDS[eyeColorIdx] ?? EYE_COLOR_IDS[0]);
  return { hairLen, hairCol, eyeCol };
}

/**
 * The look-at-player hair-and-eyes fragment for stored appearance words
 * e.g. no hair with black eyes, or short white hair with crimson eyes. Note the DLL order: LENGTH then
 * COLOUR then "hair" (the engine used to emit colour-first).
 */
export function hairAndEyesPhrase(hairLength: string, hairColor: string, eyeColor: string, data?: WorldSource): string {
  const own = worldAnchors(data).appearance;
  const len = indexOr(hairLengths(data), hairLength);
  const col = indexOr(hairColors(data), hairColor);
  const eye = indexOr(eyeColors(data), eyeColor);
  const b = appearanceBuffers(len, col, eye);
  // A world's own list prints its own word, by the same rules: the first length (or an unknown one) is no hair and drops the colour.
  const hasHair = own.hairLength ? len >= 1 && len < own.hairLength.length : len >= 1 && len <= 5;
  const hairLen = own.hairLength ? (hasHair ? `${own.hairLength[len]} ` : dll(LEN_WORD_IDS[0])) : b.hairLen;
  const hairCol = !hasHair ? "" : own.hairColor ? (own.hairColor[col] ?? own.hairColor[0]!) : b.hairCol;
  const eyeCol = own.eyeColor ? (own.eyeColor[eye] ?? own.eyeColor[0]!) : b.eyeCol;
  return `${hairLen}${hairCol} hair and ${eyeCol} eyes.`;
}
