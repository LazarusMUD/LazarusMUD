/**
 * A world's worn-slot words (SYS-platform-beta/world-worn-slot-names): `wornlocs`, the bracket tag `i` prints
 * and the word look shows in parentheses. They are lines of game text the engine reads at use (commands/inventory.ts
 * WORNLOC_IDS), so the editor's Names page edits those lines, like the coin names. The compiler stores each string once, so
 * some slots share a line: both rings, both wrists, and the two Worn slots.
 */
import { ENUM_TABLES } from "./fieldTables.js";

/** Each line of wornlocs[], once, in slot order, with the slots (item wornOn values) that print it. */
export const WORN_SLOT_TEXT: ReadonlyArray<{ id: string; slots: readonly number[] }> = [
  { id: "1138:b3c", slots: [0] }, { id: "1138:b44", slots: [1, 16] }, { id: "1138:b49", slots: [2] }, { id: "1138:b4e", slots: [3] },
  { id: "1138:b54", slots: [4, 13] }, { id: "1138:b5b", slots: [5] }, { id: "1138:b60", slots: [6] }, { id: "1138:b65", slots: [7] },
  { id: "1138:b6a", slots: [8] }, { id: "1138:b6f", slots: [9] }, { id: "1138:b74", slots: [10] }, { id: "1138:b7a", slots: [11] },
  { id: "1138:b80", slots: [12] }, { id: "1138:b89", slots: [14, 17] }, { id: "1138:b8f", slots: [15] }, { id: "1138:b94", slots: [18] },
  { id: "1138:b99", slots: [19] },
];

/** A slot's usual word (ENUM_TABLES itemWornOn, from wornlocs[]). */
export function usualWornWord(slot: number): string {
  return ENUM_TABLES.itemWornOn!.entries.find((e) => e.value === slot)?.label ?? "";
}
