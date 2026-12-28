import type { WorldState } from "./state.js";
import type { GameData } from "../types/templates.js";
import type { Player } from "../types/player.js";
import { getLegalLevel } from "../commands/equip.js";
import { ANGEL_GROUP } from "./roomAttributes.js";

/**
 * `_DISMISS_USERS_ANGELS`, one leg of `_CLEANUP_WHEN_USER_LEAVES` (quit, hangup, death
 * suicide): when the leaver's legal level is Villain (4) or FIEND (5), every monster of group 0x25 (+0x124) whose +0x114
 * (`friendly`, the engine's `lostTargetCounter`) is 0 and whose target name (+0x1a, the engine's `aggroTarget`) is the
 * leaver goes through `(monster, 1)`: the silent removal, no line, home counters down, template kill stamp.
 *
 * The DLL walks cache slots 0..monsbuf-1 (`local_8 < monsbuf`), so a monster in the last slot (monsbuf) is never sent away
 * (driven W-slot20); the engine walks that slot too (BF-011, the BF-005 off-by-one; owner 2026-10-27). The overflow (world/monsterCache.ts: the DLL would have it on disk, uncached) is walked too: the cache's
 * memory limit is a host throttle (ADR-0015, owner 2026-10-27). The removals commute, so the walk order is not visible here.
 */
export function dismissUsersAngels(world: WorldState, gameData: GameData, player: Player): void {
  const level = getLegalLevel(player.evilPoints);
  if (level !== 4 && level !== 5) return;
  for (const monster of world.monstersInCacheOrder()) {
    if ((monster.lostTargetCounter ?? 0) !== 0) continue;
    if (gameData.monsters.get(monster.templateId)?.group !== ANGEL_GROUP) continue;
    if (monster.aggroTarget !== player.id) continue;
    world.generator?.onMonsterRemoved(monster);
    world.removeMonster(monster.instanceId, true);
  }
}
