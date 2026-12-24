import type { CommandHandler } from "./dispatch.js";
import { hasAbility } from "../player/abilities.js";
import { userAbilityMap } from "../player/stats.js";
import { givenName } from "../player/names.js";
import { insideAutocombat } from "../player/autocombat.js";
import { dllLine } from "../originals/text.js";

/** Ability 0xBB (187) "Meditate": only a quest grant (player+0x722) gives it; load/save strip it below the class+level floor (F-174). */
const MEDITATE_ABILITY = 187;

// DLL `_HANDLE_COMMANDS` case 0x88 (`case 0x88:`), F-135
//   1. `_USER_HAS_ABILITY(0xbb)` fails → `break` with nothing printed. 187 lives only in the player+0x722 grant
//      table, written by quest scripts; `_LOAD_PLAYER`/`_SAVE_PLAYER` zero it below the class floor (Druid/Mage/
//      Priest 20, Cleric/Warlock/Missionary/Gypsy 23, Paladin/Bard/Ranger 27; F-174). So most players get a
//      silent no-op. Oracle: L1 Druid, L1 and L10 Mystics (2026-09-26, `MS_SCRIPT=provisioned`); a poisoned
//      L20 Mage with no grant, before and after a save (2026-10-15, multisession/aplus6.json).
//   2. Autocombat is broken (`_DISPLAY_AUTOCOMBAT_BROKEN` + `_KILL_AUTOCOMBAT`).
//   3. player[0xbe] ≥ 1 (ongoing damage / poison) →.
//   4. SP already full → SP = max,.
//   5. Else: to the room (999 =) unless already meditating
//      (the 0x7af&1 test is the meditate flag itself), then set the flag (0x7ae|0x100), clear
//      hidden (0x5ec) and resting (0x6e2&~0x400),.
// NB line is the QUIT broadcast (`_CMD_QUIT`), not this.
export const meditateCommand: CommandHandler = {
  name: "meditate",
  priority: 10,
  execute(ctx) {
    const race = ctx.gameData.races.get(ctx.player.raceId);
    const cls = ctx.gameData.classes.get(ctx.player.classId);
    if (!race || !cls) return;
    const abilities = userAbilityMap(ctx.player, race, cls, ctx.gameData);
    if (!hasAbility(abilities, MEDITATE_ABILITY)) return;

    if (insideAutocombat(ctx.player)) { // `_IS_INSIDE_AUTOCOMBAT`, as REST
      ctx.player.combatTarget = null;
      ctx.send(`\x1b[0;33m${dllLine("1188:484")}`);
      ctx.sendPrompt?.(); // _DISPLAY_AUTOCOMBAT_BROKEN ends with _PRF_PROMPT (as REST, n4c-rest-in-combat)
    }
    ctx.player.autocombatMonster = null;
    ctx.player.autocombatPlayer = null;

    if ((ctx.player.poison ?? 0) >= 1) {
      ctx.send(dllLine("1128:3a0"));
      return;
    }

    if (ctx.player.sp >= ctx.player.maxSp) {
      ctx.player.sp = ctx.player.maxSp;
      ctx.send(dllLine("1128:3bf"));
      return;
    }

    if (!ctx.player.meditating) {
      ctx.sendToRoom(dllLine("1128:3e7", givenName(ctx.player)), true);
    }
    ctx.player.meditating = true;
    ctx.player.medTick = 0; // every MEDITATE restarts the 15-cycle count, even when already meditating
    ctx.player.hidden = false;
    ctx.player.resting = false;
    ctx.send(dllLine("1128:3ff"));
  },
};
