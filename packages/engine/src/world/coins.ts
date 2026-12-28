/**
 * Coin helpers shared by the coin commands and the room line, kept in a leaf so world/ and the party code need not import
 * commands/give.ts or commands/look.ts (SYS-platform-beta/engine-runtime-import-cycles).
 */
import type { Currency } from "../types/world.js";
import { matchCurrencyName, properCurrencyName } from "../commands/currency.js";

/**
 * GIVE's and SHARE's coin word: `match_string(margv[2], currnames, 0)`, the full plural names
 * so `give 5 farthings to X` gives copper. The lines name the first four by their first word and the fifth by `usrcurnm`
 * (:.. per coin, 21ba/21cd/21e0 with usrcurnm as %s; live socialrefuse.json, the runic 21e0 line).
 */
export const COIN_KEYS: (keyof Currency)[] = ["copper", "silver", "gold", "platinum", "runic"];

export const matchCoinWord = matchCurrencyName;

/** The coin half of the line: each kind lying here with its amount, highest first (the hidden pile's too). */
export function coinParts(gc: Currency): string[] {
  const parts: string[] = [];
  const denoms: [number, number][] = [
    [gc.runic, 4],
    [gc.platinum, 3],
    [gc.gold, 2],
    [gc.silver, 1],
    [gc.copper, 0],
  ];
  for (const [amount, idx] of denoms) {
    if (amount > 0) {
      const name = properCurrencyName(amount, idx);
      parts.push(`${amount} ${name}`);
    }
  }
  return parts;
}
