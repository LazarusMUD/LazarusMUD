/**
 * The DLL keeps experience as a (billions, remainder) pair (`plr->expbil` +0x46b, `plr->exprem` +0x46f, both u32). Every
 * writer but one keeps the remainder below a billion, so the engine's single `Player.xp` total holds the same state.
 * The exception is the quest-131 take-back in `convert_old_abilities`: with the remainder at or
 * below 35,000,000 it borrows a billion as `expbil - 1, exprem + 1,060,065,408`, leaving `exprem` above a billion.
 * The pair is saved and loaded as is and lasts until the next experience gain, whose single carry
 *  normalises it. While it stands, the consumers that compare the pair lexicographically
 * (the add-experience limit, train, `experience`, top ten, the load de-level) and the `%lu%09lu` displays see
 * something the total does not. SYS-stealth/convert-abilities-xp-split.
 *
 * `Player.xpSplit` carries the DLL's billions only while the pair is not normalised; `Player.xp` stays the total.
 */

export const XP_BILLION = 1_000_000_000;

export interface XpPair {
  billions: number;
  remainder: number;
}

interface XpHolder {
  xp: number;
  /** The DLL's `expbil` while `exprem` >= 1e9 (the quest-131 borrow); absent = the pair is `divmod(xp, 1e9)`. */
  xpSplit?: number;
}

/** The DLL pair for `p`. A split that no longer matches the total (some writer set `xp` directly) is dropped. */
export function xpPair(p: XpHolder): XpPair {
  const s = p.xpSplit;
  if (s !== undefined && s >= 0) {
    const remainder = p.xp - s * XP_BILLION;
    if (remainder >= XP_BILLION && remainder < 0x1_0000_0000) return { billions: s, remainder };
  }
  return { billions: Math.floor(p.xp / XP_BILLION), remainder: p.xp % XP_BILLION };
}

/** Store a DLL pair: the total, plus the billions while the remainder is at or above a billion. */
export function setXpPair(p: XpHolder, pair: XpPair): void {
  p.xp = pair.billions * XP_BILLION + pair.remainder;
  if (pair.remainder >= XP_BILLION) p.xpSplit = pair.billions;
  else delete p.xpSplit;
}

/** A number that orders pairs the way `(expbil, exprem)` compares lexicographically (both u32). */
export function xpLexKey(pair: XpPair): number {
  return pair.billions * 0x1_0000_0000 + pair.remainder;
}

/** `expbil != 0 ? spr("%lu%09lu", expbil, exprem) : spr("%lu", exprem)`. */
export function xpPairText(pair: XpPair): string {
  return pair.billions !== 0 ? `${pair.billions}${String(pair.remainder).padStart(9, "0")}` : `${pair.remainder}`;
}

/**
 * The add of `add_experience` and `_ADD_QUEST_EXP`: `n` (taken unsigned) loses a billion into
 * `expbil` while it is >= 1e9, then `exprem += n` and ONE carry if that reached a billion. A split pair plus a small
 * gain therefore normalises; a gain of ~905M or more onto one leaves it split.
 */
export function addXpPair(p: XpHolder, n: number): void {
  const pair = xpPair(p);
  let add = n >>> 0;
  while (add >= XP_BILLION) {
    add -= XP_BILLION;
    pair.billions = (pair.billions + 1) >>> 0;
  }
  pair.remainder = (pair.remainder + add) >>> 0;
  if (pair.remainder >= XP_BILLION) {
    pair.remainder -= XP_BILLION;
    pair.billions = (pair.billions + 1) >>> 0;
  }
  setXpPair(p, pair);
}

/** The amount `add_experience`'s gain line prints: what is left after the billions loop. */
export const xpGainShown = (n: number): number => (n >>> 0) % XP_BILLION;
