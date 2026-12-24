import type { GameData } from "../types/templates.js";
import type { Player } from "../types/player.js";
import type { WorldState } from "../world/state.js";
import type { Rng } from "../util/rng.js";
import { roomKey } from "../types/templates.js";
import { seesHidden } from "./seeHidden.js";

/**
 * `_DISPLAY_USERS_HIDDEN_IN_ROOM`: the hidden-user half of a bare `search`
 * (`_CMD_SEARCH` -> `_DISPLAY_ITEMS_IN_ROOM` search mode, its only caller). It walks every in-game user in usrnum order
 * but the searcher; a user in the searcher's room whose hide flag (+0x5ec) is set is SPOTTED when the searcher holds the
 * see-hidden flag (+0x6e3 & 0x20 — no roll) or else when `GENRDN(0,100) < searcher +0x5ed` (the displayed perception;
 * one draw per hider, [0,99]). A spotted hider loses the hide flag (+0x5ec = 0) and the sneak bit (+0x6e2 & ~4) and
 * gains the off-guard latch (+0x6e2 |= 0x8000, `combat/offGuard.ts`'s second producer); nobody is told. The result is
 * the spotted names in order. `SYS-give-drag/see-hidden-readers`; driven by `see_hidden_search.json`
 * (`commands/seeHidden.drivenTrace.test.ts`).
 */
export function spotHiddenUsers(searcher: Player, world: WorldState, gd: GameData, rng: Rng): Player[] {
  const here = roomKey(searcher.room);
  const sees = seesHidden(searcher, gd);
  const spotted: Player[] = [];
  for (const p of world.playersInChannelOrder()) {
    if (p.id === searcher.id || p.hungUp || roomKey(p.room) !== here || !p.hidden) continue;
    if (!sees && searcher.perception <= rng.roll(0, 99)) continue;
    p.offGuard = true;
    p.sneaking = false;
    p.hidden = false;
    spotted.push(p);
  }
  return spotted;
}
