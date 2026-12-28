import type { GameData } from "../types/templates.js";
import type { Player } from "../types/player.js";
import { dynamicAbilityMap } from "./stats.js";
import { SEE_HIDDEN_ABILITY_ID } from "./abilities.js";

/**
 * The see-hidden flag, player +0x6e3 & 0x20 (the +0x6e2 word's 0x2000). Its only producer is ability 57 SeeHidden in
 * `_UPDATE_DYNAMIC_WITH_ABILITY`'s 24-entry table (an OR-FLAG, F-130: `0x6e2 |= 0x2000` whatever the value), re-accumulated from every ability
 * source (race, class, worn items, active spells, grants) each `_UPDATE_DYNAMIC_STATS`. The engine keeps no stored flag: it reads the same
 * accumulation (`player/abilities.ts`), so it is current at every use.
 *
 * Readers in the DLL (a hidden player, `+0x5ec`, is shown or found only to a holder) and where each lives in the engine
 * (census with evidence: mmud/docs/systems/give-drag.md, SYS-give-drag/see-hidden-readers):
 *   ported: `_FIND_ACTION_TARGET` (commands/party.ts `findTarget`: invite, follow, uninvite, drag; commands/action.ts `findActionTarget`:
 *   emotes; commands/look.ts `lookAtTarget`), `_CMD_DRAG`'s 14df arm, `_CMD_GIVE`, `_SHARE_CURRENCY`, `_COUNT_VALID_TARGETS`
 *   (castNoTarget `hasAbility(57)`), `_DISPLAY_ROOM_DESC` (look.ts `displayRoom`: a hider listed "(Hidden)"), `_CMD_LOOK <player>`,
 *   `_DISPLAY_USERS_HIDDEN_IN_ROOM` (player/hiddenSearch.ts, bare `search`).
 *   redundant after the find (unreachable: the find already refuses a hider the viewer cannot see): `_CMD_INVITE`'s own test,
 *   `_CMD_LOOK`'s post-find test, `_CMD_CAST`'s, `_CMD_ANY_ATTACK`'s, `_CMD_ROB`'s.
 *   not ported, the verb has no engine path: `_ATTACK_USER_USER`, `_RESTART_AUTOCOMBAT`, `_CMD_ANY_ATTACK` (SYS-pvp), `_CMD_ROB`
 *   (SYS-rob-stash/pvp-rob), `_CMD_CAST` at a player (SYS-quit-reroll-disconnect/quit-interrupt-casts: `_CAST_USER_TARGET`).
 */
export function seesHidden(p: Player, gd: GameData): boolean {
  // The stored bit: current as of the last `update_dynamic_stats` (a quest grant of 57 waits for it; SYS-rest-meditate/derived-refresh-window).
  return ((dynamicAbilityMap(p, gd).get(SEE_HIDDEN_ABILITY_ID) ?? 0) & 0x2000) !== 0;
}
