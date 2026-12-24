/**
 * `_ADD_QUEST_EXP(usrnum, n, 0)`: the script `addexp N` op. SYS-quests/xp-no-gate.
 *
 * The DLL keeps experience in two forms. `player+0x3c` is the old raw 32-bit accumulator (only `_ADD_EXPERIENCE`
 * and `_CREATE_PLAYER` touch it; nothing reads it back but the character editor's check for experience above none).
 * The live form is a billions counter (`+0x46b`, a u32 over experience_lo/hi) and a sub-billion remainder (`+0x46f`,
 * a u32 over field_46f/471). The add runs only when `flagsByte & 0x20` (`+0x7b8`: the experience-restructured bit, line
 * set by `_CREATE_PLAYER` for every new character and by `_RESTRUCTURE_EXPERIENCE` for every legacy record that
 * `_LOAD_PLAYER`, `_SHOW_STATUS` or the `exp` display meets), so a player in the game always has it.
 *
 * The add is: N (the ATOL long, taken UNSIGNED, so `addexp -20000` is +4,294,947,296) loses 1e9 and bumps the
 * billions counter while it is >= 1e9; then `remainder += N`, and one more carry if that reached 1e9. There is
 * NO XTRALVL training gate (`experienceAwardRefused` belongs to `_ADD_EXPERIENCE` only), no level-up check, no
 * gang tithe, and no text (the script call passes param_4 = 0). Driven: configs/script_matched_action.json
 * `addexp-*` cases (quests/script.drivenTrace.test.ts).
 */
import { setXpPair, xpPair } from "../player/xpPair.js";

export const XP_RADIX = 1_000_000_000;

export interface QuestExpState {
  /** `flagsByte & 0x20`. */
  restructured: boolean;
  /** `+0x46b` (u32). */
  billions: number;
  /** `+0x46f` (u32). */
  remainder: number;
}

/** `_ADD_QUEST_EXP` on the split experience words; `n` is the ATOL long. */
export function addQuestExpSplit(s: QuestExpState, n: number): void {
  if (!s.restructured) return;
  let add = n >>> 0;
  while (add >= XP_RADIX) {
    add -= XP_RADIX;
    s.billions = (s.billions + 1) >>> 0;
  }
  s.remainder = (s.remainder + add) >>> 0;
  if (s.remainder >= XP_RADIX) {
    s.remainder -= XP_RADIX;
    s.billions = (s.billions + 1) >>> 0;
  }
}

/**
 * The vanilla add on the engine's `Player.xp`, which holds the live total `billions * 1e9 + remainder` (the engine has
 * no separate billions word and no legacy `+0x3c`). Every engine player is restructured, so the flag defaults to set.
 * Kept as the transcription the driven `addexp-*` cases diff; play uses `addQuestExp` (BF-006).
 */
export function addQuestExpVanilla(p: { xp: number; xpSplit?: number }, n: number, restructured = true): void {
  const s: QuestExpState = { restructured, ...xpPair(p) }; // a split pair (player/xpPair.ts) adds as the DLL pair
  addQuestExpSplit(s, n);
  setXpPair(p, s);
}

/**
 * `addexp N` in play. BF-006 (mmud/docs/vanilla-bug-fixes.md): vanilla takes a negative N unsigned, so the shipped
 * `addexp -20000` penalty (block 1329, the "start over" quest reset) awards ~4.29e9 instead. The engine subtracts
 * it, floored at 0. A non-negative N is the vanilla add exactly.
 */
export function addQuestExp(p: { xp: number; xpSplit?: number }, n: number, restructured = true): void {
  if (n >= 0) return addQuestExpVanilla(p, n, restructured);
  if (!restructured) return;
  p.xp = Math.max(0, p.xp + n);
  delete p.xpSplit; // the BF-006 subtract works on the total (no vanilla counterpart to keep a split pair for)
}
