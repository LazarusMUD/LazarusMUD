import type { Player } from "../types/player.js";
import type { GameData } from "../types/templates.js";
import { CastingType } from "../types/common.js";
import { AbilityId, liveUserAbilities, userAbilityMap } from "../player/stats.js";
import { hasAbility } from "../player/abilities.js";
import type { Capability } from "@lazarus/protocol/messages";
import { isMartialArtsClass } from "../combat/fighter.js";

/**
 * The client's capability set (client-ui-spec §6.2). No new game rules: each entry reads the
 * engine's own gate for the matching mechanic.
 *
 * - `stealth`: ability 103 (Stealthy) or 102 (LightFooted) present in the live ability view —
 *   the same presence test `calculateSecondaryStats` feeds `stealth()`, which returns 0 without
 *   either, so a character without them can never pass the sneak/hide roll.
 * - `spells`: the class casts at all (`castingType != 0`; `classes.json`).
 * - `meditate`: ability 187 present, `_CMD_MEDITATE`'s own gate (`commands/meditate.ts` reads the same non-live map; without
 *   it MEDITATE prints nothing), so a client can rest instead of sending a meditate that does nothing.
 * - `picklock`: Picklocks above 0, `_CMD_PICKLOCK`'s own gate (`commands/picklock.ts`: at 0 it never rolls).
 * - `martial`: the class fights with martial arts, the class table's Punch ability (29), `combat/fighter.ts` `isMartialArtsClass`
 *   without the live map: the class, not a spell grant (owner s472). Mystic only on the vanilla data; any class an edited world
 *   gives Punch gets it (SYS-platform-beta/editor-martial-class-flag). The client offers its martial-arts card on it.
 *
 * Order is fixed (union order) so a changed set compares by value.
 */
export function deriveCapabilities(player: Player, gameData: GameData): Capability[] {
  const caps: Capability[] = [];
  const ab = liveUserAbilities(player, gameData);
  if (hasAbility(ab, AbilityId.Stealthy) || hasAbility(ab, AbilityId.LightFooted)) caps.push("stealth");
  const cls = gameData.classes.get(player.classId);
  if ((cls?.castingType ?? CastingType.NonCaster) !== CastingType.NonCaster) caps.push("spells");
  if (player.picklocks > 0) caps.push("picklock");
  const race = gameData.races.get(player.raceId);
  if (race && cls && hasAbility(userAbilityMap(player, race, cls, gameData), AbilityId.Meditate)) caps.push("meditate");
  if (cls && isMartialArtsClass(cls)) caps.push("martial");
  return caps;
}
