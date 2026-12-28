import type { Player } from "../types/player.js";

/**
 * What a typed command ends before its own body runs: resting (+0x6e2 & 0x400) and meditating (+0x7ae & 0x100).
 * SYS-rest-meditate/clear-lifecycle (2026-10-30), driven: `_HANDLE_COMMANDS` over every command-table index, bare and with one junk argument, on a
 * player seeded resting + meditating (scripts/dll-driver/gen-rest-clear-cases.py, fixtures/driven/rest-meditate/clear-lifecycle.json). The DLL's
 * the sentence (every action ends the rest and the meditation) (the per-command clears, e.g. cmd_get / cmd_drop / cmd_give) runs at the top of
 * the command: BEFORE its target or item is looked up, so a refused `drop zzz`, `get`, or a move into a wall still ends the rest. A command whose
 * junk-argument form is speech (return 0: `attack zzz`, `reroll x`) clears nothing at entry; its own handler clears once the target resolves.
 *
 * Index lists are the DLL command-table indices (command-table.ts `code`). Not in either list (the driven sweep left rest AND meditate set, or the
 * command owns its own transition): informational verbs (look, status, inventory, ...), quit, the speech channels, invite / uninvite, REST, MEDITATE.
 * Surface: the table is the whole 136-index command table (instance AND every verb), bare and one-argument forms.
 * Driven separately: the stealth bits and a valid argument / scene (validArgClears.drivenTrace.test.ts, gen-stealth-args-cases.py): rest and meditation clear at entry only;
 * SNEAK and HIDE clear in the handlers, at each DLL clear point (speech, DEPOSIT / WITHDRAW, BUY / SELL, PICKLOCK, SHARE, EQUIP, ...).
 */
const CLEARS_BARE: ReadonlySet<number> = new Set([
  0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 11, 21, 24, 25, 26, 27, 28, 31, 32, 35, 36, 37, 38, 44, 47, 48, 49, 59, 62, 64, 65, 66, 67, 68, 76, 77, 81, 82, 83, 84, 85,
  88, 94, 95, 100, 103, 108, 120, 122, 134, 135,
]);
const CLEARS_WITH_ARG: ReadonlySet<number> = new Set([
  0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 21, 24, 25, 26, 27, 28, 31, 32, 35, 36, 37, 38, 42, 44, 47, 48, 59, 64, 65, 66, 67, 68, 69, 76, 77, 81, 82, 83, 84, 85, 88, 94,
  95, 96, 100, 103, 108, 110, 120, 122, 134, 135,
]);

/** End resting and meditating for the command whose `_PARSE_COMMAND` index is `code` (a no-op for an index outside the table). */
export function clearRestMeditateOnEntry(player: Pick<Player, "resting" | "meditating">, code: number | undefined, args: string): void {
  if (code === undefined) return;
  if ((args.trim() === "" ? CLEARS_BARE : CLEARS_WITH_ARG).has(code)) {
    player.resting = false;
    player.meditating = false;
  }
}
