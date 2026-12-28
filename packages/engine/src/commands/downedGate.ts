/**
 * The mortally-wounded gate of `_HANDLE_COMMANDS` (SYS-death-respawn/incapacitation).
 *
 * After `_PARSE_COMMAND` has found a command index (unparsed input and speech never get here), a player whose HP
 * (+0xb0) is below 1, or whose +0x6e3 & 8 is set, runs only the commands in the 25-entry table at : every
 * other index prints 1128:0 (`ESC[1;31;40m`) + and ends the command (the normal prompt follows). The table's
 * second column holds each entry's handler address: 0x13e (the ordinary dispatch switch) for 24 of them and 0x10e,
 * the REFUSAL block itself, for JOIN (0x2a). So JOIN is in the table and is refused all the same.
 *
 * Live: hninjtmp at HP -64 typed `e` and `quit`, both answered the bright-red line
 * + prompt (logs/oracle-daemon/session-hninjtmp-2026-10-18T16-00-36-573Z.raw); a downed Hdisptwo (HP -5)
 * typing `n`, `s` got the same and `look` ran normally (draglife.json, `downedPartner`). The engine has no writer of
 * +0x6e3 & 8 (the decompile has none either: no `|= 0x800` on +0x6e2 anywhere), so only HP < 1 closes the gate.
 */
import { dllLine } from "../originals/text.js";
import { factTable } from "../originals/factTables.js";

/** The refusal line: bright red (the colour 1128:0 sets) +. A function: the text is read after boot installs it. */
export const downedRefusal = (): string => `\x1b[1;31;40m${dllLine("1128:1a")}`;

/**
 * True when a downed player's command index `code` is refused: anything outside the running world's `downed_commands`
 * table, and an entry whose handler is the refusal (1.11p: JOIN, 0x2a, at).
 */
export function downedRefuses(code: number): boolean {
  return !factTable("downed_commands").some((e) => e.code === code && e.runs);
}

/** The gate's condition: HP below 1 (the +0x6e3 & 8 half has no writer, see above). */
export function isDowned(p: { hp: number }): boolean {
  return p.hp < 1;
}
