/**
 * PURGE <spell>: `_CMD_PURGE(player)` (`_HANDLE_COMMANDS` case 0x81, no sysop test). SYS-spells/purge-verb, F-204.
 * It is a PLAYER verb: it drops a spell from the caller's own book. Disassembled with scripts/ne-disasm.py (Ghidra hides the finder's
 * flag and the count test):
 *
 *   - `_MARGC < 2` (no word after the verb) or a null player returns 0: the line falls to speech (F-019);
 *   - else `RSTRIN`, then `_FIND_SPELL_IN_SPELLBOOK(_USRNUM, MARGV[1], &words, FLAG, &count)` with count = 0 going in. FLAG is **1**
 *     (`push 1` at, as `_CMD_CAST`'s; `_EXECUTE_INPUT`'s spell-word test passes 0), so the typed text also matches as a prefix of
 *     any word of the full name, not only the short name (`findSpellInSpellbook(.., prefix = true)`);
 *   - only when a spell was found AND `count < 2` (`cmp [bp-0xa], 2 / jge` at): PRF line
 *      with the spell's full name (+2), `_TELL_USER`, then `_PURGE_SPELL_FROM_SPELLBOOK(player, id)`, which walks
 *     all 100 slots and zeroes every slot holding that id (no compaction; the count byte +0x473 is untouched, copies beyond it go too);
 *   - returns 1 either way, so a miss is silent and `_EXECUTE_INPUT` adds the prompt.
 *
 * `_PURGE` never calls `_TERMINATE_MULTIPLE_MATCHES`, but the finder's `_ADD_MULTIPLE_OPTION` PRFs the header and one "-- name" line per
 * inexact hit straight into the buffer; `_EXECUTE_INPUT` flushes the buffer after the handler returns 1. So the list is SHOWN: for several
 * hits (count >= 2) it is all the player sees (nothing is purged), and for ONE inexact hit (a prefix, or a full name when the spell has a short
 * name) it comes first and the "Purging" line follows. An exact hit (the short name, or the typed full name) lists nothing for the short
 * name and still lists the one name for the full name. Driven: purge.drivenTrace.test.ts over configs/purge.json (164 cases).
 *
 * Not modelled (no-finding: the engine's spellbook has no count byte +0x473, so a slot beyond the count cannot exist here).
 */
import type { CommandContext, CommandHandler, CommandOutcome } from "./dispatch.js";
import { findSpellInSpellbook } from "./spellMath.js";
import { ambiguityLines } from "./items.js";
import { dllLine } from "../originals/text.js";

export const purgeCommand: CommandHandler = {
  name: "PURGE",
  priority: 50,
  execute(ctx: CommandContext): void | CommandOutcome {
    const text = ctx.args.trim();
    if (text === "") return { fallthrough: true }; // _MARGC < 2: returns 0
    const book = ctx.player.spellbook;
    const found = findSpellInSpellbook(ctx, text, true);
    // _ADD_MULTIPLE_OPTION's PRFs: the header and every inexact hit, left in the buffer for _EXECUTE_INPUT's flush
    if (found.options.length > 0) for (const line of ambiguityLines(found.options)) ctx.send(line);
    if (found.spell && found.count < 2) {
      ctx.send(dllLine("11e8:28a9", found.spell.name));
      for (let k = 0; k < book.length; k++) if (book[k] === found.spell.id) book[k] = null; // _PURGE_SPELL_FROM_SPELLBOOK
      ctx.player.dirty = true;
    }
  },
};
