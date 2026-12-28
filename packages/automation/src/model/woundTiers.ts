/**
 * SYS-platform-beta/client-originals-wound-tiers (ADR-0040 rule 4; design approved by main s701): the monster health line
 * `look` prints (engine commands/look.ts getMonsterHealthText) and its seven wound tiers, read from the login set by id
 * (@lazarus/protocol/originalsClient `foeCondition`, `woundTiers`). The client keeps only the RANK (0 = mildest, 6 = worst),
 * the tier's position in the role; the words are the running world's.
 *
 * A world that leaves any tier out turns the whole role off (a gap would shift every rank): no match, never a guess.
 */
import { formatToRegExp, fromOriginals, roleLine, roleList } from "./originals.js";

/** The bar width shown for each rank: the middle of its HP-percent band (look.ts cut points 100/85/70/50/30/20). */
export const BAND_MID: readonly number[] = [100, 92, 77, 59, 39, 24, 10];

/** The seven tier words in rank order, or null when the world did not send all of them. */
export const woundTierWords = fromOriginals((): readonly string[] | null => {
  const words = roleList("woundTiers");
  return words.every((w): w is string => w !== undefined && w.length > 0) ? words : null;
});

const foeConditionRe = fromOriginals((): RegExp | null => {
  const line = roleLine("foeCondition");
  return line && woundTierWords() ? new RegExp(`^${formatToRegExp(line)}$`) : null;
});

/** A monster health line's tier word and rank, or null (not that line, a word that is not a tier, or the role off). */
export function readFoeCondition(line: string): { word: string; rank: number } | null {
  const re = foeConditionRe();
  const words = woundTierWords();
  if (!re || !words) return null;
  const m = re.exec(line);
  if (!m) return null;
  // The tier is the format's last conversion; the subject before it is the monster's pronoun.
  const word = m[m.length - 1] ?? "";
  const rank = words.indexOf(word);
  return rank < 0 ? null : { word, rank };
}
