/**
 * Reserved (command-word) given names — the exact predicate of vanilla's creation submit check.
 *
 * Source (micro-oracle, 2026-10-04): `_LJNDUN` upper-cases the given name and calls
 * `_PARSE_COMMAND(&out, NAME)`; the call returns `*out != 10`, where 10 is the parser's
 * "unknown word" sentinel, and ANY nonzero result refuses the name (the "reserved command word" path).
 * `_PARSE_COMMAND` was driven in isolation over 97,908 words (every A..ZZZ, every command-table
 * spelling with all prefixes and +1-letter extensions, seeded mutations, seeded random words, suffix
 * probes of the swallow-the-rest roots; `scripts/dll-driver/configs/parse_command_names.json`,
 * rig `run-string-sweep.py`) and the table below is exactly the refused set for letter-only words.
 *
 * It is NOT "prefix of a command" and NOT the engine's own command lookup:
 *  - an accepted spelling follows a route down the DLL's character trie: `N`,`NORTH`,`NE`,`EAS`,`EAST`...
 *    are refused but `NO`, `NOR`, `NORT` (anchor: "Nort") are not; `AU`/`BA` etc. follow the trie, not
 *    "any prefix"; directions are ordinary command words here;
 *  - `VERB*` and `VERS*` swallow the rest of the token (no end-of-word test at the leaf), so EVERY
 *    word starting VERB or VERS is refused (VERBATIM, VERSAILLES...);
 *  - `BORROW` plus exactly two letters is refused (the leaf tests word[8], not word[6]); `BORROW`
 *    plus ONE letter reads PAST the terminator; the live game refuses it (oracle 2026-10-04,
 *    "Borrowa"/"Borrowe"), see `isReservedNameIndeterminate`; `BORROW` plus 3+ letters is accepted;
 *  - non-letters: the shortcut leaves `'` `-` `/` `>` swallow the rest of the word; `?` is refused
 *    only when alone. (The name validator rejects non-letters first; kept for predicate completeness.)
 * `KILLLBLW`, which `extract-command-table.py` lists as a spelling, is NOT refused by the driven DLL.
 *
 * The predicate reads the running world's command words (fact table `command_words`, commands/commandWords.ts): for a
 * vanilla world they are decoded from the same `_PARSE_COMMAND` code, and commandTrie.test.ts proves the decode equal to
 * that sweep. A given name is parsed with nothing after it (the name buffer ends at its NUL).
 */
import { factTable } from "../originals/factTables.js";
import { worldCommandParser } from "../commands/commandWords.js";

/**
 * True when vanilla's `_LJNDUN` refuses `givenName` as a command word (`_PARSE_COMMAND` != unknown).
 * A stem short of its count (1.11p `BORROW`+1 letter) over-reads past the NUL; the live game refuses it (the stale byte is
 * NUL there: oracle 2026-10-04, "Borrowa", "Borrowe"), so it is reported reserved; `isReservedNameIndeterminate` still
 * identifies it.
 */
export function isReservedName(givenName: string): boolean {
  if (givenName.length === 0) return false;
  return worldCommandParser()(givenName.toUpperCase(), "") !== undefined;
}

/**
 * True for the words whose `_PARSE_COMMAND` result depends on the byte after the terminator (a stem with fewer extra
 * characters than its leaf tests; 1.11p: the 26 `BORROW` + one letter): refused when it is NUL, accepted when it is
 * anything else. In vanilla that byte is stale stack in `_LJNDUN`'s 10-byte name buffer, not reproducible from the desk.
 */
export function isReservedNameIndeterminate(givenName: string): boolean {
  const upper = givenName.toUpperCase();
  return factTable("command_words").some((e) =>
    e.anyAfter?.some((a) => upper.startsWith(a.stem) && upper.length > a.stem.length && upper.length < a.stem.length + a.count),
  );
}

/**
 * The command a reserved given name reads as, for the wizard's hint (SYS-character-creation/name-guidance): the longest
 * spelling it starts an unbroken run of spellings to ("KIC" -> "KICK"; "N" stays "N", since "NO" is no word). Undefined
 * when the name is not a whole spelling (not reserved, or refused by a rule that names no single word: a prefix form, a stem).
 */
export function reservedNameCommand(givenName: string): string | undefined {
  const upper = givenName.toUpperCase();
  const entry = factTable("command_words").find((e) => e.spellings.includes(upper));
  if (!entry) return undefined;
  const words = new Set(entry.spellings);
  let best = upper;
  for (const s of entry.spellings) {
    if (s.length <= best.length || !s.startsWith(upper)) continue;
    let unbroken = true;
    for (let len = upper.length + 1; len < s.length && unbroken; len++) unbroken = words.has(s.slice(0, len));
    if (unbroken) best = s;
  }
  return best;
}
