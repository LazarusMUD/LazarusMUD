/**
 * A world's coin names (SYS-platform-beta/world-currency-names). The four fixed coins are already per world: their names are
 * lines of game text (`currname1` singular, `currnames` plural), which the
 * engine reads at each use (commands/currency.ts). The fifth, runic, is the sysop's USRCURNM game option
 * one string for both. So currency is no `names` table group: the editor's Names page edits those eight lines.
 */
import { ENUM_TABLES, type EnumEntry } from "./fieldTables.js";

/** The text ids of the four fixed coins' names, copper 0 .. platinum 3: `one` = currname1[], `many` = currnames[]. */
export const COIN_TEXT_IDS = {
  one: ["1138:ce8", "1138:cf8", "1138:d05", "1138:d10"],
  many: ["1138:c8d", "1138:c9e", "1138:cac", "1138:cb8"],
} as const;

/**
 * The four fixed coins' entries (ENUM_TABLES itemCostType). The names are the game's, so the release holds only our words and each
 * entry's `textId`: a page shows the operator's own through its `labelOf` (editor fieldLabels.ts), never `label` alone.
 */
export function usualCoins(): EnumEntry[] {
  return ENUM_TABLES.itemCostType!.entries.filter((e) => e.value! <= 3);
}

/** USRCURNM's default (WCCMMUD.MSG `USRCURNM {runic coins}`): the fifth coin's name until the sysop sets another. */
export const RUNIC_USUAL = "runic coins";

/**
 * `ljnsame(typed, name)`: `typed` starts `name` or starts one of its later words, ignoring case. The engine's copy
 * (commands/items.ts) is the one the game runs; this one lets the editor say what a typed coin name will find, and a test
 * holds the two to the same answers.
 */
export function typedFinds(typed: string, name: string): boolean {
  const t = typed.toLowerCase();
  const n = name.toLowerCase();
  if (t.length === 0 || n.length === 0) return false;
  let i = 0;
  for (;;) {
    if (n.startsWith(t, i)) return true;
    while (i < n.length && n[i] !== " ") i++;
    while (i < n.length && n[i] === " ") i++;
    if (i >= n.length) return false;
  }
}

/**
 * The coin a typed word means (`match_string(word, currnames, 0)`): the first of the five plural names it
 * finds, copper first, else -1. Every coin verb looks the word up this way.
 */
export function coinTyped(typed: string, plurals: readonly string[]): number {
  return plurals.findIndex((p) => typedFinds(typed, p));
}

const COIN = ["copper", "silver", "gold", "platinum", "runic"] as const;

/**
 * Why these plural names would not each find their own coin when a player types them in full (empty = they do). `plurals`
 * is the four fixed coins' names; `runic` the fifth's. The game takes the first coin a typed word finds, so a coin is lost to
 * an earlier one whose name has its whole name at a word start ("bits" after "copper bits"). Runic is the sysop's: it is
 * checked only for the note the page shows, never to refuse a fixed coin's name.
 */
export function coinNameProblems(plurals: readonly string[], runic: string = RUNIC_USUAL): { problems: string[]; runicNote: string | null } {
  const all = [...plurals, runic];
  const lost = (i: number) => {
    const name = all[i]!.trim();
    const j = name === "" ? -1 : coinTyped(name, all);
    return j >= 0 && j !== i ? j : -1;
  };
  const problems: string[] = [];
  for (let i = 0; i < plurals.length; i++) {
    const j = lost(i);
    if (j >= 0) problems.push(`Typing "${all[i]!.trim()}" would mean the ${COIN[j]} coins ("${all[j]}"), not the ${COIN[i]} coins. Choose a name the ${COIN[j]} name does not have at the start of a word.`);
  }
  const r = lost(4);
  const runicNote = r >= 0 ? `Typing the runic name "${runic}" would mean the ${COIN[r]} coins ("${all[r]}"). Rename that coin, or change the runic name.` : null;
  return { problems, runicNote };
}
